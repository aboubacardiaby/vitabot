"""
VitaBot — Pydantic Schemas
Request and response models for all API endpoints.
Sensitive PHI is never exposed in list endpoints; full detail requires explicit access.
"""

from __future__ import annotations
from datetime import datetime
from typing import Optional, List, Any, Dict
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
import re


# ─────────────────────────── Base ────────────────────────────────────────────

class BaseResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True, use_enum_values=True)


# ─────────────────────────── Auth ────────────────────────────────────────────

class LoginRequest(BaseModel):
    username: str = Field(..., min_length=3, max_length=64)
    password: str = Field(..., min_length=8)


class TokenResponse(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    expires_in: int
    role: str


class RefreshRequest(BaseModel):
    refresh_token: str


# ─────────────────────────── M2M / Client Credentials ────────────────────────

class ClientPrincipal(BaseModel):
    """Returned by get_current_user() for machine-to-machine (M2M) tokens."""
    id: str          # = client_id string (not a users FK)
    username: str    # = client name
    role: str        # UserRole value
    is_active: bool
    token_type: str = "client"


class ClientTokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int


class APIClientCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=128)
    description: Optional[str] = None
    role: str = Field(default="technician")


class APIClientResponse(BaseResponse):
    id: str
    client_id: str
    name: str
    description: Optional[str]
    role: str
    is_active: bool
    created_at: datetime
    last_used_at: Optional[datetime]


class APIClientCreatedResponse(APIClientResponse):
    client_secret: str  # shown ONCE at creation/rotation


# ─────────────────────────── User ────────────────────────────────────────────

class UserCreate(BaseModel):
    username: str = Field(..., min_length=3, max_length=64)
    email: str = Field(..., pattern=r"^[\w.+-]+@[\w-]+\.[a-zA-Z]{2,}$")
    full_name: str = Field(..., min_length=2, max_length=128)
    password: str = Field(..., min_length=12)
    role: str = Field(default="viewer")
    department: Optional[str] = None
    license_number: Optional[str] = None

    @field_validator("password")
    @classmethod
    def password_strength(cls, v: str) -> str:
        if not re.search(r"[A-Z]", v):
            raise ValueError("Password must contain at least one uppercase letter.")
        if not re.search(r"[0-9]", v):
            raise ValueError("Password must contain at least one digit.")
        if not re.search(r"[!@#$%^&*(),.?\":{}|<>]", v):
            raise ValueError("Password must contain at least one special character.")
        return v


class UserResponse(BaseResponse):
    id: str
    username: str
    full_name: str
    role: str
    department: Optional[str]
    is_active: bool
    last_login: Optional[datetime]
    created_at: datetime


class UserUpdate(BaseModel):
    full_name: Optional[str] = None
    department: Optional[str] = None
    is_active: Optional[bool] = None


# ─────────────────────────── Patient ─────────────────────────────────────────

class PatientCreate(BaseModel):
    mrn: Optional[str] = Field(None, min_length=4, max_length=32)  # auto-generated if omitted
    first_name: str = Field(..., min_length=1, max_length=64)
    last_name: str = Field(..., min_length=1, max_length=64)
    date_of_birth: str = Field(..., pattern=r"^\d{4}-\d{2}-\d{2}$")  # YYYY-MM-DD
    sex: str = Field(..., pattern=r"^[MFO]$")
    ward: Optional[str] = None
    bed_number: Optional[str] = None
    consent_signed: bool = False


class PatientSummary(BaseResponse):
    """Safe minimal view — no raw PHI, only for list endpoints."""
    id: str
    sex: str
    ward: Optional[str]
    bed_number: Optional[str]
    is_active: bool
    consent_signed: bool
    admission_date: Optional[datetime]


class PatientDetail(PatientSummary):
    """Full view — includes decrypted PHI, requires audit log."""
    mrn: str
    first_name: str
    last_name: str
    date_of_birth: str


class PatientUpdate(BaseModel):
    ward: Optional[str] = None
    bed_number: Optional[str] = None
    consent_signed: Optional[bool] = None
    discharge_date: Optional[datetime] = None
    is_active: Optional[bool] = None


# ─────────────────────────── Vitals ──────────────────────────────────────────

class VitalRecordCreate(BaseModel):
    patient_id: str
    heart_rate: Optional[float] = Field(None, ge=0, le=300)
    spo2: Optional[float] = Field(None, ge=0, le=100)
    systolic_bp: Optional[float] = Field(None, ge=0, le=350)
    diastolic_bp: Optional[float] = Field(None, ge=0, le=250)
    body_temp_f: Optional[float] = Field(None, ge=80, le=115)
    respiratory_rate: Optional[float] = Field(None, ge=0, le=80)
    blood_glucose: Optional[float] = Field(None, ge=0, le=1000)
    pain_score: Optional[int] = Field(None, ge=0, le=10)
    qrs_duration_ms: Optional[float] = None
    qtc_ms: Optional[float] = None
    rhythm_label: Optional[str] = None
    pr_interval_ms: Optional[float] = None
    raw_waveform_json: Optional[List[float]] = None
    sensor_quality: float = Field(default=1.0, ge=0, le=1)
    artifact_flagged: bool = False
    notes: Optional[str] = None
    recorded_by_bot: str = "VitaBot-Unit-01"


class VitalRecordResponse(BaseResponse):
    id: str
    patient_id: str
    recorded_at: datetime
    recorded_by_bot: str
    heart_rate: Optional[float]
    hr_status: Optional[str]
    spo2: Optional[float]
    spo2_status: Optional[str]
    systolic_bp: Optional[float]
    diastolic_bp: Optional[float]
    bp_status: Optional[str]
    body_temp_f: Optional[float]
    temp_status: Optional[str]
    respiratory_rate: Optional[float]
    rr_status: Optional[str]
    blood_glucose: Optional[float]
    glucose_status: Optional[str]
    mean_arterial_pressure: Optional[float]
    pain_score: Optional[int]
    rhythm_label: Optional[str]
    qrs_duration_ms: Optional[float]
    qtc_ms: Optional[float]
    sensor_quality: float
    artifact_flagged: bool


class VitalTrendPoint(BaseModel):
    recorded_at: datetime
    heart_rate: Optional[float]
    spo2: Optional[float]
    systolic_bp: Optional[float]
    diastolic_bp: Optional[float]
    body_temp_f: Optional[float]
    respiratory_rate: Optional[float]


# ─────────────────────────── AI Analysis ─────────────────────────────────────

class Differential(BaseModel):
    name: str
    confidence: float = Field(..., ge=0, le=1)
    reasoning: str
    action: str  # "monitor" | "alert" | "urgent"
    evidence_basis: Optional[str] = None


class Recommendation(BaseModel):
    title: str
    detail: str
    guideline_source: Optional[str] = None
    urgency: str = "routine"  # routine | urgent | emergent


class AIAnalysisResponse(BaseResponse):
    id: str
    patient_id: str
    vital_record_id: str
    generated_at: datetime
    model_version: str
    model_confidence: float
    inference_duration_ms: Optional[float]
    differentials: List[Differential]
    feature_attributions: Dict[str, float]
    recommendations: List[Recommendation]
    disclaimer: str
    reviewed_by: Optional[str]
    reviewed_at: Optional[datetime]
    physician_notes: Optional[str]
    physician_agreed: Optional[bool]


class PhysicianReview(BaseModel):
    agreed: bool
    notes: Optional[str] = None


# ─────────────────────────── Alerts ──────────────────────────────────────────

class AlertResponse(BaseResponse):
    id: str
    patient_id: str
    triggered_at: datetime
    severity: str
    status: str
    alert_type: str
    title: str
    message: str
    affected_vitals: List[str]
    notification_sent: bool
    acknowledged_by: Optional[str]
    acknowledged_at: Optional[datetime]


class AlertAcknowledge(BaseModel):
    resolution_notes: Optional[str] = None


# ─────────────────────────── Audit Log ───────────────────────────────────────

class AuditLogResponse(BaseResponse):
    id: str
    timestamp: datetime
    user_id: Optional[str]
    user_role: Optional[str]
    action: str
    resource_type: Optional[str]
    resource_id: Optional[str]
    patient_id: Optional[str]
    description: Optional[str]
    success: bool


# ─────────────────────────── Medications ─────────────────────────────────────

class MedicationCreate(BaseModel):
    patient_id: str
    medication_name: str = Field(..., min_length=1, max_length=256)
    dosage: str = Field(..., min_length=1, max_length=64)
    route: str = Field(..., pattern=r"^(oral|iv|im|subcut|topical|inhaled|other)$")
    frequency: str = Field(..., min_length=1, max_length=128)
    start_date: Optional[datetime] = None
    end_date: Optional[datetime] = None
    notes: Optional[str] = None


class MedicationUpdate(BaseModel):
    dosage: Optional[str] = None
    frequency: Optional[str] = None
    status: Optional[str] = Field(None, pattern=r"^(active|completed|discontinued|on_hold)$")
    end_date: Optional[datetime] = None
    notes: Optional[str] = None


class MedicationResponse(BaseResponse):
    id: str
    patient_id: str
    medication_name: str
    dosage: str
    route: str
    frequency: str
    status: str
    prescribed_by: Optional[str]
    prescribed_at: datetime
    start_date: Optional[datetime]
    end_date: Optional[datetime]
    notes: Optional[str]
    created_at: datetime


# ─────────────────────────── Robot Status ────────────────────────────────────

class RobotStatusCreate(BaseModel):
    unit_id: str
    firmware_version: Optional[str] = None
    battery_pct: Optional[float] = Field(None, ge=0, le=100)
    sensor_ok: bool = True
    mobility_ok: bool = True
    network_ok: bool = True
    ai_engine_ok: bool = True
    encryption_ok: bool = True
    last_patient_id: Optional[str] = None
    uptime_seconds: Optional[int] = None
    extra_telemetry: Optional[Dict[str, Any]] = None


class RobotStatusResponse(BaseResponse):
    id: str
    unit_id: str
    reported_at: datetime
    firmware_version: Optional[str]
    battery_pct: Optional[float]
    sensor_ok: bool
    mobility_ok: bool
    network_ok: bool
    ai_engine_ok: bool
    encryption_ok: bool
    uptime_seconds: Optional[int]


# ─────────────────────────── Pagination ──────────────────────────────────────

class PaginatedResponse(BaseModel):
    total: int
    page: int
    page_size: int
    pages: int
    items: List[Any]
