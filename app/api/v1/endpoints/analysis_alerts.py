"""VitaBot — AI Analysis, Alerts, Audit Log, and Robot Status Endpoints"""

from typing import List, Optional
import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, desc, and_

from app.db.session import get_db
from app.models.models import AIAnalysis, Alert, AlertStatus, AuditLog, RobotStatus, User
from app.schemas.schemas import (
    AIAnalysisResponse, PhysicianReview,
    AlertResponse, AlertAcknowledge,
    AuditLogResponse, RobotStatusCreate, RobotStatusResponse
)
from app.core.dependencies import get_current_user, require_physician_or_above, require_admin, get_audit_user_id
from app.schemas.schemas import ClientPrincipal
from app.services.audit_alert_service import AuditService

# ── AI Analysis ───────────────────────────────────────────────────────────────
ai_router = APIRouter(prefix="/analyses", tags=["AI Analysis"])


@ai_router.get("/patient/{patient_id}", response_model=List[AIAnalysisResponse])
async def list_analyses(
    patient_id: str,
    limit: int = Query(20, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """List recent AI analyses for a patient."""
    result = await db.execute(
        select(AIAnalysis)
        .where(AIAnalysis.patient_id == patient_id)
        .order_by(desc(AIAnalysis.generated_at))
        .limit(limit)
    )
    analyses = result.scalars().all()
    return analyses


@ai_router.get("/{analysis_id}", response_model=AIAnalysisResponse)
async def get_analysis(
    analysis_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(get_current_user),
):
    result = await db.execute(select(AIAnalysis).where(AIAnalysis.id == analysis_id))
    analysis = result.scalar_one_or_none()
    if not analysis:
        raise HTTPException(status_code=404, detail="Analysis not found.")
    await AuditService.log(db, "READ", user_id=get_audit_user_id(current_user), user_role=current_user.role,
                           resource_type="ai_analysis", resource_id=analysis_id,
                           patient_id=analysis.patient_id, description="AI analysis record accessed")
    return analysis


@ai_router.post("/{analysis_id}/review", response_model=AIAnalysisResponse)
async def physician_review(
    analysis_id: str,
    body: PhysicianReview,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_physician_or_above),
):
    """
    Physician reviews and attests to (or overrides) the AI analysis.
    All reviews are immutably audit-logged.
    """
    if isinstance(current_user, ClientPrincipal):
        raise HTTPException(status_code=403, detail="This action requires a human clinical user.")

    result = await db.execute(select(AIAnalysis).where(AIAnalysis.id == analysis_id))
    analysis = result.scalar_one_or_none()
    if not analysis:
        raise HTTPException(status_code=404, detail="Analysis not found.")

    analysis.reviewed_by = current_user.id
    analysis.reviewed_at = datetime.now(timezone.utc)
    analysis.physician_agreed = body.agreed
    analysis.physician_notes = body.notes
    db.add(analysis)

    await AuditService.log(
        db, "PHYSICIAN_REVIEW",
        user_id=get_audit_user_id(current_user), user_role=current_user.role,
        resource_type="ai_analysis", resource_id=analysis_id,
        patient_id=analysis.patient_id,
        description=f"Physician {'agreed' if body.agreed else 'overrode'} AI analysis. Notes: {body.notes or 'None'}",
    )
    return analysis


# ── Alerts ────────────────────────────────────────────────────────────────────
alert_router = APIRouter(prefix="/alerts", tags=["Clinical Alerts"])


@alert_router.get("", response_model=List[AlertResponse])
async def list_alerts(
    patient_id: Optional[str] = None,
    status_filter: Optional[str] = None,
    severity: Optional[str] = None,
    limit: int = Query(50, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
    current_user=Depends(get_current_user),
):
    q = select(Alert).order_by(desc(Alert.triggered_at))
    if patient_id:
        q = q.where(Alert.patient_id == patient_id)
    if status_filter:
        q = q.where(Alert.status == status_filter)
    if severity:
        q = q.where(Alert.severity == severity)
    q = q.limit(limit)
    result = await db.execute(q)
    return result.scalars().all()


@alert_router.post("/{alert_id}/acknowledge", response_model=AlertResponse)
async def acknowledge_alert(
    alert_id: str,
    body: AlertAcknowledge,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Acknowledge a pending alert — required before it can be resolved."""
    result = await db.execute(select(Alert).where(Alert.id == alert_id))
    alert = result.scalar_one_or_none()
    if not alert:
        raise HTTPException(status_code=404, detail="Alert not found.")
    if alert.status not in (AlertStatus.PENDING, AlertStatus.ACKNOWLEDGED):
        raise HTTPException(status_code=400, detail=f"Alert already {alert.status}.")
    if isinstance(current_user, ClientPrincipal):
        raise HTTPException(status_code=403, detail="This action requires a human clinical user.")

    alert.status = AlertStatus.ACKNOWLEDGED
    alert.acknowledged_by = current_user.id
    alert.acknowledged_at = datetime.now(timezone.utc)
    alert.resolution_notes = body.resolution_notes
    db.add(alert)

    await AuditService.log(
        db, "ALERT_ACKNOWLEDGED",
        user_id=get_audit_user_id(current_user), user_role=current_user.role,
        resource_type="alert", resource_id=alert_id,
        patient_id=alert.patient_id,
        description=f"Alert '{alert.alert_type}' acknowledged. Notes: {body.resolution_notes or 'None'}",
    )
    return alert


@alert_router.post("/{alert_id}/resolve", response_model=AlertResponse)
async def resolve_alert(
    alert_id: str,
    body: AlertAcknowledge,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_physician_or_above),
):
    result = await db.execute(select(Alert).where(Alert.id == alert_id))
    alert = result.scalar_one_or_none()
    if not alert:
        raise HTTPException(status_code=404, detail="Alert not found.")

    if isinstance(current_user, ClientPrincipal):
        raise HTTPException(status_code=403, detail="This action requires a human clinical user.")

    alert.status = AlertStatus.RESOLVED
    if not alert.acknowledged_by:
        alert.acknowledged_by = current_user.id
        alert.acknowledged_at = datetime.now(timezone.utc)
    alert.resolution_notes = body.resolution_notes
    db.add(alert)

    await AuditService.log(db, "ALERT_RESOLVED", user_id=get_audit_user_id(current_user), user_role=current_user.role,
                           resource_type="alert", resource_id=alert_id, patient_id=alert.patient_id,
                           description=f"Alert '{alert.alert_type}' resolved.")
    return alert


# ── Audit Log ─────────────────────────────────────────────────────────────────
audit_router = APIRouter(prefix="/audit", tags=["Audit Log"])


@audit_router.get("", response_model=List[AuditLogResponse])
async def get_audit_log(
    patient_id: Optional[str] = None,
    user_id: Optional[str] = None,
    action: Optional[str] = None,
    limit: int = Query(100, ge=1, le=500),
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_admin),
):
    """
    Query the immutable audit trail. Admin only.
    Returns records matching specified filters.
    """
    q = select(AuditLog).order_by(desc(AuditLog.timestamp))
    if patient_id:
        q = q.where(AuditLog.patient_id == patient_id)
    if user_id:
        q = q.where(AuditLog.user_id == user_id)
    if action:
        q = q.where(AuditLog.action == action)
    q = q.limit(limit)
    result = await db.execute(q)
    return result.scalars().all()


# ── Robot Status ──────────────────────────────────────────────────────────────
robot_router = APIRouter(prefix="/robots", tags=["Robot Status"])


@robot_router.post("/heartbeat", response_model=RobotStatusResponse, status_code=201)
async def robot_heartbeat(
    body: RobotStatusCreate,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """VitaBot unit sends a heartbeat with telemetry data."""
    status_record = RobotStatus(
        id=str(uuid.uuid4()),
        unit_id=body.unit_id,
        firmware_version=body.firmware_version,
        battery_pct=body.battery_pct,
        sensor_ok=body.sensor_ok,
        mobility_ok=body.mobility_ok,
        network_ok=body.network_ok,
        ai_engine_ok=body.ai_engine_ok,
        encryption_ok=body.encryption_ok,
        last_patient_id=body.last_patient_id,
        uptime_seconds=body.uptime_seconds,
        extra_telemetry=body.extra_telemetry or {},
    )
    db.add(status_record)
    await db.flush()
    return status_record


@robot_router.get("/status", response_model=List[RobotStatusResponse])
async def get_robot_status(
    db: AsyncSession = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Return the most recent heartbeat for each robot unit."""
    from sqlalchemy import func as sqlfunc
    subq = (
        select(RobotStatus.unit_id, sqlfunc.max(RobotStatus.reported_at).label("latest"))
        .group_by(RobotStatus.unit_id)
        .subquery()
    )
    q = select(RobotStatus).join(
        subq,
        and_(RobotStatus.unit_id == subq.c.unit_id, RobotStatus.reported_at == subq.c.latest)
    )
    result = await db.execute(q)
    return result.scalars().all()
