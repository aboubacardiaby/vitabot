"""VitaBot — Patient Endpoints"""

import uuid, hashlib, secrets
from datetime import datetime
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func

from app.db.session import get_db
from app.models.models import Patient
from app.schemas.schemas import PatientCreate, PatientSummary, PatientDetail, PatientUpdate
from app.core.security import encrypt_phi, decrypt_phi
from app.core.dependencies import get_current_user, require_physician_or_above, get_client_ip, get_user_agent, get_audit_user_id
from app.services.audit_alert_service import AuditService

router = APIRouter(prefix="/patients", tags=["Patients"])


def _mrn_hash(mrn: str) -> str:
    return hashlib.sha256(mrn.encode()).hexdigest()


def _generate_mrn() -> str:
    """Generate a unique MRN: VB-YYYY-XXXXXX (e.g. VB-2026-A3F9C1)."""
    year = datetime.utcnow().year
    suffix = secrets.token_hex(3).upper()
    return f"VB-{year}-{suffix}"


def _to_detail(p: Patient) -> PatientDetail:
    return PatientDetail(
        id=p.id, sex=p.sex, ward=p.ward, bed_number=p.bed_number,
        is_active=p.is_active, consent_signed=p.consent_signed,
        admission_date=p.admission_date,
        mrn=decrypt_phi(p.mrn_encrypted),
        first_name=decrypt_phi(p.first_name_enc),
        last_name=decrypt_phi(p.last_name_enc),
        date_of_birth=decrypt_phi(p.dob_encrypted),
    )


def _to_summary(p: Patient) -> PatientSummary:
    return PatientSummary(
        id=p.id, sex=p.sex, ward=p.ward, bed_number=p.bed_number,
        is_active=p.is_active, consent_signed=p.consent_signed,
        admission_date=p.admission_date,
    )


@router.post("", response_model=PatientDetail, status_code=201)
async def create_patient(
    body: PatientCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_physician_or_above),
):
    """Register a new patient. MRN is auto-generated if not provided. All PHI is encrypted before storage."""
    # Auto-generate a unique MRN if not supplied, retrying on collision
    if body.mrn:
        mrn = body.mrn
        mrn_h = _mrn_hash(mrn)
        existing = await db.execute(select(Patient).where(Patient.mrn_hash == mrn_h))
        if existing.scalar_one_or_none():
            raise HTTPException(status_code=409, detail="Patient with this MRN already exists.")
    else:
        for _ in range(10):
            mrn = _generate_mrn()
            mrn_h = _mrn_hash(mrn)
            existing = await db.execute(select(Patient).where(Patient.mrn_hash == mrn_h))
            if not existing.scalar_one_or_none():
                break
        else:
            raise HTTPException(status_code=500, detail="Could not generate a unique MRN. Please try again.")

    from datetime import datetime, timezone
    patient = Patient(
        id=str(uuid.uuid4()),
        mrn_hash=mrn_h,
        mrn_encrypted=encrypt_phi(mrn),
        first_name_enc=encrypt_phi(body.first_name),
        last_name_enc=encrypt_phi(body.last_name),
        dob_encrypted=encrypt_phi(body.date_of_birth),
        sex=body.sex,
        ward=body.ward,
        bed_number=body.bed_number,
        consent_signed=body.consent_signed,
        consent_date=datetime.now(timezone.utc) if body.consent_signed else None,
        admission_date=datetime.now(timezone.utc),
    )
    db.add(patient)
    await db.flush()
    await AuditService.log(db, "CREATE", user_id=get_audit_user_id(current_user), user_role=current_user.role,
                           resource_type="patient", resource_id=patient.id, patient_id=patient.id,
                           description="New patient registered",
                           ip_address=get_client_ip(request), user_agent=get_user_agent(request))
    return _to_detail(patient)


@router.get("", response_model=list[PatientSummary])
async def list_patients(
    ward: Optional[str] = None,
    is_active: bool = True,
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """List patients — returns summaries without raw PHI."""
    q = select(Patient).where(Patient.is_active == is_active)
    if ward:
        q = q.where(Patient.ward == ward)
    q = q.offset((page - 1) * page_size).limit(page_size)
    result = await db.execute(q)
    patients = result.scalars().all()
    return [_to_summary(p) for p in patients]


@router.get("/{patient_id}", response_model=PatientDetail)
async def get_patient(
    patient_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Get full patient detail. PHI access is audit-logged."""
    result = await db.execute(select(Patient).where(Patient.id == patient_id))
    patient = result.scalar_one_or_none()
    if not patient:
        raise HTTPException(status_code=404, detail="Patient not found.")
    await AuditService.log(db, "READ", user_id=get_audit_user_id(current_user), user_role=current_user.role,
                           resource_type="patient", resource_id=patient_id, patient_id=patient_id,
                           description="Patient PHI accessed",
                           ip_address=get_client_ip(request), user_agent=get_user_agent(request))
    return _to_detail(patient)


@router.patch("/{patient_id}", response_model=PatientDetail)
async def update_patient(
    patient_id: str,
    body: PatientUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_physician_or_above),
):
    result = await db.execute(select(Patient).where(Patient.id == patient_id))
    patient = result.scalar_one_or_none()
    if not patient:
        raise HTTPException(status_code=404, detail="Patient not found.")
    updates = body.model_dump(exclude_unset=True)
    for field, value in updates.items():
        setattr(patient, field, value)

    # Auto-set discharge_date when deactivating and none was provided
    if updates.get("is_active") is False and not patient.discharge_date:
        from datetime import datetime, timezone
        patient.discharge_date = datetime.now(timezone.utc)

    db.add(patient)
    await AuditService.log(db, "UPDATE", user_id=get_audit_user_id(current_user), user_role=current_user.role,
                           resource_type="patient", resource_id=patient_id, patient_id=patient_id,
                           description=f"Patient record updated: {list(updates.keys())}",
                           ip_address=get_client_ip(request), user_agent=get_user_agent(request))
    return _to_detail(patient)
