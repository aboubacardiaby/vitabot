"""VitaBot — Medication Log Endpoints"""

from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, desc
import uuid

from app.db.session import get_db
from app.models.models import Medication
from app.schemas.schemas import MedicationCreate, MedicationUpdate, MedicationResponse
from app.core.dependencies import get_current_user, require_physician_or_above, get_client_ip, get_user_agent, get_audit_user_id
from app.schemas.schemas import ClientPrincipal
from app.services.audit_alert_service import AuditService

router = APIRouter(prefix="/medications", tags=["Medications"])


@router.post("", response_model=MedicationResponse, status_code=201)
async def create_medication(
    body: MedicationCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_physician_or_above),
):
    """Prescribe a new medication for a patient. Physician or above only."""
    if isinstance(current_user, ClientPrincipal):
        raise HTTPException(status_code=403, detail="This action requires a human clinical user.")
    med = Medication(
        id=str(uuid.uuid4()),
        patient_id=body.patient_id,
        medication_name=body.medication_name,
        dosage=body.dosage,
        route=body.route,
        frequency=body.frequency,
        start_date=body.start_date,
        end_date=body.end_date,
        notes=body.notes,
        prescribed_by=current_user.id,
    )
    db.add(med)
    await db.flush()
    await AuditService.log(
        db, "CREATE", user_id=get_audit_user_id(current_user), user_role=current_user.role,
        resource_type="medication", resource_id=med.id, patient_id=body.patient_id,
        description=f"Medication prescribed: {body.medication_name} {body.dosage}",
        ip_address=get_client_ip(request), user_agent=get_user_agent(request),
    )
    return med


@router.get("/patient/{patient_id}", response_model=List[MedicationResponse])
async def list_medications(
    patient_id: str,
    status: Optional[str] = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """List all medications for a patient, newest first."""
    q = select(Medication).where(Medication.patient_id == patient_id)
    if status:
        q = q.where(Medication.status == status)
    q = q.order_by(desc(Medication.prescribed_at)).offset((page - 1) * page_size).limit(page_size)
    result = await db.execute(q)
    return result.scalars().all()


@router.patch("/{med_id}", response_model=MedicationResponse)
async def update_medication(
    med_id: str,
    body: MedicationUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_physician_or_above),
):
    """Update medication status, dosage, or notes. Physician or above only."""
    result = await db.execute(select(Medication).where(Medication.id == med_id))
    med = result.scalar_one_or_none()
    if not med:
        raise HTTPException(status_code=404, detail="Medication not found.")

    updates = body.model_dump(exclude_unset=True)
    for field, value in updates.items():
        setattr(med, field, value)
    db.add(med)

    await AuditService.log(
        db, "UPDATE", user_id=get_audit_user_id(current_user), user_role=current_user.role,
        resource_type="medication", resource_id=med_id, patient_id=med.patient_id,
        description=f"Medication updated: {list(updates.keys())}",
        ip_address=get_client_ip(request), user_agent=get_user_agent(request),
    )
    return med
