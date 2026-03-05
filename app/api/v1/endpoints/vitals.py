"""VitaBot — Vital Records Endpoints"""

import uuid
from typing import Optional, List
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, desc

from app.db.session import get_db
from app.models.models import Patient, VitalRecord, AIAnalysis
from app.schemas.schemas import VitalRecordCreate, VitalRecordResponse, VitalTrendPoint, AIAnalysisResponse
from app.core.dependencies import get_current_user, get_client_ip, get_user_agent, get_audit_user_id
from app.services.audit_alert_service import AuditService, AlertService
from app.services.ai_service import run_analysis, classify_vital_status
from app.core.config import settings

router = APIRouter(prefix="/vitals", tags=["Vital Signs"])


@router.post("", response_model=dict, status_code=201)
async def record_vitals(
    body: VitalRecordCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """
    Submit a vital signs snapshot from the VitaBot robot.
    Automatically:
      1. Classifies each vital's status (normal/elevated/low/critical)
      2. Persists the VitalRecord
      3. Runs AI differential analysis
      4. Evaluates alert threshold rules
      5. Writes audit log entry
    Returns the vital record and AI analysis together.
    """
    # Verify patient exists
    result = await db.execute(select(Patient).where(Patient.id == body.patient_id))
    patient = result.scalar_one_or_none()
    if not patient:
        raise HTTPException(status_code=404, detail="Patient not found.")
    if not patient.consent_signed:
        raise HTTPException(status_code=403, detail="Patient consent not on file. Cannot record vitals.")

    vital_data = body.model_dump()

    # Auto-classify vital statuses
    statuses = classify_vital_status(vital_data)

    record = VitalRecord(
        id=str(uuid.uuid4()),
        patient_id=body.patient_id,
        recorded_by_bot=body.recorded_by_bot,
        heart_rate=body.heart_rate,
        spo2=body.spo2,
        systolic_bp=body.systolic_bp,
        diastolic_bp=body.diastolic_bp,
        body_temp_f=body.body_temp_f,
        respiratory_rate=body.respiratory_rate,
        blood_glucose=body.blood_glucose,
        pain_score=body.pain_score,
        qrs_duration_ms=body.qrs_duration_ms,
        qtc_ms=body.qtc_ms,
        rhythm_label=body.rhythm_label,
        pr_interval_ms=body.pr_interval_ms,
        raw_waveform_json=body.raw_waveform_json,
        sensor_quality=body.sensor_quality,
        artifact_flagged=body.artifact_flagged,
        notes=body.notes,
        mean_arterial_pressure=(
            body.diastolic_bp + (body.systolic_bp - body.diastolic_bp) / 3
            if body.systolic_bp is not None and body.diastolic_bp is not None
            else None
        ),
        **statuses,
    )
    db.add(record)
    await db.flush()

    # Run AI analysis
    analysis_output = run_analysis(vital_data)
    analysis = AIAnalysis(
        id=str(uuid.uuid4()),
        patient_id=body.patient_id,
        vital_record_id=record.id,
        model_version=analysis_output.model_version,
        model_confidence=analysis_output.model_confidence,
        inference_duration_ms=analysis_output.inference_duration_ms,
        differentials=analysis_output.differentials,
        feature_attributions=analysis_output.feature_attributions,
        recommendations=analysis_output.recommendations,
        disclaimer=analysis_output.disclaimer,
    )
    db.add(analysis)
    await db.flush()

    # Evaluate alert rules
    alerts = await AlertService.evaluate_and_create(db, record, body.patient_id)

    # Audit log
    await AuditService.log(
        db, "AI_INFERENCE",
        user_id=get_audit_user_id(current_user), user_role=current_user.role,
        resource_type="vital_record", resource_id=record.id,
        patient_id=body.patient_id,
        description=f"Vitals recorded + AI analysis #{analysis.id} — {len(alerts)} alert(s) triggered",
        ip_address=get_client_ip(request), user_agent=get_user_agent(request),
    )

    return {
        "vital_record_id": record.id,
        "analysis_id": analysis.id,
        "alerts_triggered": len(alerts),
        "alert_ids": [a.id for a in alerts],
        "model_confidence": analysis.model_confidence,
        "differentials_count": len(analysis.differentials),
        "recorded_at": record.recorded_at,
    }


@router.get("/patient/{patient_id}", response_model=List[VitalRecordResponse])
async def get_vitals_for_patient(
    patient_id: str,
    limit: int = Query(50, ge=1, le=500),
    before: Optional[datetime] = None,
    request: Request = None,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Return recent vital records for a patient, newest first."""
    q = select(VitalRecord).where(VitalRecord.patient_id == patient_id)
    if before:
        q = q.where(VitalRecord.recorded_at < before)
    q = q.order_by(desc(VitalRecord.recorded_at)).limit(limit)
    result = await db.execute(q)
    records = result.scalars().all()

    await AuditService.log(db, "READ", user_id=get_audit_user_id(current_user), user_role=current_user.role,
                           resource_type="vital_records", patient_id=patient_id,
                           description=f"Fetched {len(records)} vital records")
    return records


@router.get("/patient/{patient_id}/trend", response_model=List[VitalTrendPoint])
async def get_vital_trend(
    patient_id: str,
    hours: int = Query(24, ge=1, le=168),
    db: AsyncSession = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Return trend data for the last N hours — lightweight for charting."""
    from datetime import timedelta
    cutoff = datetime.now(timezone.utc) - timedelta(hours=hours)
    q = (select(VitalRecord)
         .where(VitalRecord.patient_id == patient_id)
         .where(VitalRecord.recorded_at >= cutoff)
         .order_by(VitalRecord.recorded_at))
    result = await db.execute(q)
    records = result.scalars().all()
    return [
        VitalTrendPoint(
            recorded_at=r.recorded_at,
            heart_rate=r.heart_rate,
            spo2=r.spo2,
            systolic_bp=r.systolic_bp,
            diastolic_bp=r.diastolic_bp,
            body_temp_f=r.body_temp_f,
            respiratory_rate=r.respiratory_rate,
        )
        for r in records
    ]


@router.get("/{record_id}", response_model=VitalRecordResponse)
async def get_vital_record(
    record_id: str,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(get_current_user),
):
    result = await db.execute(select(VitalRecord).where(VitalRecord.id == record_id))
    record = result.scalar_one_or_none()
    if not record:
        raise HTTPException(status_code=404, detail="Vital record not found.")
    return record
