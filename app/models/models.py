"""
VitaBot — Database Models
Complete ORM models for users, patients, vitals, AI analyses, alerts, and audit logs.
All PHI columns are stored encrypted; plain values are decrypted in service layer.
"""

import uuid
from datetime import datetime, timezone
from sqlalchemy import (
    Column, String, Float, Integer, Boolean, DateTime, Text,
    ForeignKey, Enum as SAEnum, JSON, Index
)
from sqlalchemy.orm import relationship
import enum

from app.db.session import Base


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _uuid() -> str:
    return str(uuid.uuid4())


# ── Enums ─────────────────────────────────────────────────────────────────────

class UserRole(str, enum.Enum):
    ADMIN         = "admin"
    PHYSICIAN     = "physician"
    NURSE         = "nurse"
    TECHNICIAN    = "technician"
    VIEWER        = "viewer"


class AlertSeverity(str, enum.Enum):
    INFO     = "info"
    LOW      = "low"
    MEDIUM   = "medium"
    HIGH     = "high"
    CRITICAL = "critical"


class AlertStatus(str, enum.Enum):
    PENDING      = "pending"
    ACKNOWLEDGED = "acknowledged"
    RESOLVED     = "resolved"
    DISMISSED    = "dismissed"


class VitalStatus(str, enum.Enum):
    NORMAL   = "normal"
    ELEVATED = "elevated"
    LOW      = "low"
    CRITICAL = "critical"


# ── User ──────────────────────────────────────────────────────────────────────

class User(Base):
    """
    Healthcare professional with role-based access control.
    Passwords are bcrypt-hashed; name/email are AES-encrypted at rest.
    """
    __tablename__ = "users"

    id              = Column(String, primary_key=True, default=_uuid)
    username        = Column(String(64), unique=True, nullable=False, index=True)
    email_encrypted = Column(String(512), nullable=False)           # encrypted
    full_name_enc   = Column(String(512), nullable=False)           # encrypted
    hashed_password = Column(String(128), nullable=False)
    role            = Column(SAEnum(UserRole), default=UserRole.VIEWER, nullable=False)
    department      = Column(String(100))
    license_number  = Column(String(64))                            # encrypted
    is_active       = Column(Boolean, default=True, nullable=False)
    is_mfa_enabled  = Column(Boolean, default=False)
    last_login      = Column(DateTime(timezone=True))
    created_at      = Column(DateTime(timezone=True), default=_now)
    updated_at      = Column(DateTime(timezone=True), default=_now, onupdate=_now)

    # Relationships
    audit_logs      = relationship("AuditLog",   back_populates="user", lazy="select")
    alerts_acked    = relationship("Alert",      back_populates="acknowledged_by_user",
                                   foreign_keys="Alert.acknowledged_by", lazy="select")



# ── APIClient ─────────────────────────────────────────────────────────────────

class APIClient(Base):
    """
    Machine-to-machine (M2M) API client for robot units and third-party integrations.
    Uses OAuth2 Client Credentials Grant (RFC 6749 §4.4).
    """
    __tablename__ = "api_clients"

    id                 = Column(String, primary_key=True, default=_uuid)
    client_id          = Column(String(64), unique=True, nullable=False, index=True)
    client_secret_hash = Column(String(128), nullable=False)   # bcrypt hash
    name               = Column(String(128), nullable=False)
    description        = Column(Text, nullable=True)
    role               = Column(SAEnum(UserRole), default=UserRole.TECHNICIAN, nullable=False)
    is_active          = Column(Boolean, default=True, nullable=False)
    created_by         = Column(String, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at         = Column(DateTime(timezone=True), default=_now, nullable=False)
    last_used_at       = Column(DateTime(timezone=True), nullable=True)

    creator            = relationship("User", foreign_keys=[created_by])


# ── Patient ───────────────────────────────────────────────────────────────────

class Patient(Base):
    """
    Patient demographics. All PII/PHI stored encrypted.
    Medical Record Number (MRN) is hashed for lookup + encrypted for display.
    """
    __tablename__ = "patients"

    id               = Column(String, primary_key=True, default=_uuid)
    mrn_hash         = Column(String(64), unique=True, nullable=False, index=True) # SHA-256
    mrn_encrypted    = Column(String(512), nullable=False)
    first_name_enc   = Column(String(512), nullable=False)
    last_name_enc    = Column(String(512), nullable=False)
    dob_encrypted    = Column(String(512), nullable=False)   # ISO date encrypted
    sex              = Column(String(1), nullable=False)     # M/F/O — not sensitive
    ward             = Column(String(32))
    bed_number       = Column(String(16))
    admission_date   = Column(DateTime(timezone=True))
    discharge_date   = Column(DateTime(timezone=True))
    is_active        = Column(Boolean, default=True, nullable=False)
    consent_signed   = Column(Boolean, default=False)
    consent_date     = Column(DateTime(timezone=True))
    created_at       = Column(DateTime(timezone=True), default=_now)
    updated_at       = Column(DateTime(timezone=True), default=_now, onupdate=_now)

    # Relationships
    vital_records    = relationship("VitalRecord",  back_populates="patient",
                                    cascade="all, delete-orphan", lazy="select")
    ai_analyses      = relationship("AIAnalysis",   back_populates="patient",
                                    cascade="all, delete-orphan", lazy="select")
    alerts           = relationship("Alert",        back_populates="patient",
                                    cascade="all, delete-orphan", lazy="select")
    audit_logs       = relationship("AuditLog",     back_populates="patient", lazy="select")
    medications      = relationship("Medication",   back_populates="patient",
                                    cascade="all, delete-orphan", lazy="select")

    __table_args__ = (
        Index("ix_patients_ward_bed", "ward", "bed_number"),
    )


# ── VitalRecord ───────────────────────────────────────────────────────────────

class VitalRecord(Base):
    """
    Single timestamped snapshot of all sensor readings for one patient.
    Each row represents one polling cycle from the VitaBot robot.
    """
    __tablename__ = "vital_records"

    id                 = Column(String, primary_key=True, default=_uuid)
    patient_id         = Column(String, ForeignKey("patients.id", ondelete="CASCADE"),
                                nullable=False)
    recorded_at        = Column(DateTime(timezone=True), default=_now, nullable=False)
    recorded_by_bot    = Column(String(64), default="VitaBot-Unit-01")

    # ── Core vitals ──
    heart_rate         = Column(Float)     # bpm
    hr_status          = Column(SAEnum(VitalStatus), default=VitalStatus.NORMAL)

    spo2               = Column(Float)     # %
    spo2_status        = Column(SAEnum(VitalStatus), default=VitalStatus.NORMAL)

    systolic_bp        = Column(Float)     # mmHg
    diastolic_bp       = Column(Float)     # mmHg
    bp_status          = Column(SAEnum(VitalStatus), default=VitalStatus.NORMAL)

    body_temp_f        = Column(Float)     # °F
    temp_status        = Column(SAEnum(VitalStatus), default=VitalStatus.NORMAL)

    respiratory_rate   = Column(Float)     # breaths/min
    rr_status          = Column(SAEnum(VitalStatus), default=VitalStatus.NORMAL)

    blood_glucose      = Column(Float)     # mg/dL
    glucose_status     = Column(SAEnum(VitalStatus), default=VitalStatus.NORMAL)

    mean_arterial_pressure = Column(Float) # mmHg
    pain_score         = Column(Integer)   # 0–10 VAS

    # ── ECG derived ──
    qrs_duration_ms    = Column(Float)
    qtc_ms             = Column(Float)
    rhythm_label       = Column(String(64))   # e.g. "Sinus Tachycardia"
    pr_interval_ms     = Column(Float)

    # ── SpO2 waveform (raw, optional) ──
    raw_waveform_json  = Column(JSON)      # compressed array of samples

    # ── Data quality ──
    sensor_quality     = Column(Float, default=1.0)  # 0–1
    artifact_flagged   = Column(Boolean, default=False)
    notes              = Column(Text)

    # Relationship
    patient            = relationship("Patient", back_populates="vital_records")
    ai_analysis        = relationship("AIAnalysis", back_populates="vital_record",
                                      uselist=False, lazy="select")

    __table_args__ = (
        Index("ix_vital_records_patient_time", "patient_id", "recorded_at"),
    )


# ── AIAnalysis ────────────────────────────────────────────────────────────────

class AIAnalysis(Base):
    """
    AI inference result tied to a specific VitalRecord.
    Stores differential diagnoses, feature attributions (SHAP), confidence scores,
    recommended actions, and full model provenance for auditability.
    """
    __tablename__ = "ai_analyses"

    id                     = Column(String, primary_key=True, default=_uuid)
    patient_id             = Column(String, ForeignKey("patients.id", ondelete="CASCADE"),
                                    nullable=False)
    vital_record_id        = Column(String, ForeignKey("vital_records.id", ondelete="CASCADE"),
                                    nullable=False, unique=True)
    generated_at           = Column(DateTime(timezone=True), default=_now, nullable=False)

    # ── Model metadata ──
    model_version          = Column(String(32))
    model_confidence       = Column(Float)          # Overall confidence 0–1
    inference_duration_ms  = Column(Float)

    # ── Diagnoses (JSON array of {name, confidence, reasoning, action}) ──
    differentials          = Column(JSON, nullable=False, default=list)

    # ── SHAP feature importances {feature: weight} ──
    feature_attributions   = Column(JSON, default=dict)

    # ── Recommended interventions (JSON array) ──
    recommendations        = Column(JSON, default=list)

    # ── Mandatory disclaimer attached to every record ──
    disclaimer             = Column(Text, default=(
        "All findings are advisory and require validation by a licensed clinician. "
        "VitaBot AI does not diagnose or prescribe. Final care decisions rest with "
        "the attending physician."
    ))

    # ── Physician review ──
    reviewed_by            = Column(String, ForeignKey("users.id"), nullable=True)
    reviewed_at            = Column(DateTime(timezone=True))
    physician_notes        = Column(Text)
    physician_agreed       = Column(Boolean)  # NULL = not yet reviewed

    # Relationships
    patient                = relationship("Patient",     back_populates="ai_analyses")
    vital_record           = relationship("VitalRecord", back_populates="ai_analysis")
    reviewer               = relationship("User",        foreign_keys=[reviewed_by])


# ── Alert ─────────────────────────────────────────────────────────────────────

class Alert(Base):
    """
    Clinical alert triggered when vitals cross configured thresholds.
    Tracks notification delivery and clinician acknowledgement.
    """
    __tablename__ = "alerts"

    id                = Column(String, primary_key=True, default=_uuid)
    patient_id        = Column(String, ForeignKey("patients.id", ondelete="CASCADE"),
                               nullable=False)
    vital_record_id   = Column(String, ForeignKey("vital_records.id"), nullable=True)
    triggered_at      = Column(DateTime(timezone=True), default=_now, nullable=False)

    severity          = Column(SAEnum(AlertSeverity), nullable=False)
    status            = Column(SAEnum(AlertStatus), default=AlertStatus.PENDING)
    alert_type        = Column(String(64))          # e.g. "TACHYCARDIA", "HYPERTENSION"
    title             = Column(String(256), nullable=False)
    message           = Column(Text, nullable=False)
    affected_vitals   = Column(JSON, default=list)  # list of vital names

    # Notification tracking
    notified_users    = Column(JSON, default=list)   # list of user IDs
    notification_sent = Column(Boolean, default=False)
    notification_at   = Column(DateTime(timezone=True))

    # Acknowledgement
    acknowledged_by   = Column(String, ForeignKey("users.id"), nullable=True)
    acknowledged_at   = Column(DateTime(timezone=True))
    resolution_notes  = Column(Text)

    # Relationships
    patient              = relationship("Patient", back_populates="alerts")
    acknowledged_by_user = relationship("User",   back_populates="alerts_acked",
                                         foreign_keys=[acknowledged_by])

    __table_args__ = (
        Index("ix_alerts_patient_status", "patient_id", "status"),
    )


# ── AuditLog ──────────────────────────────────────────────────────────────────

class AuditLog(Base):
    """
    Immutable HIPAA audit trail. Every data access, modification, and AI inference
    is recorded here. Rows are never updated or deleted (7-year retention).
    HMAC signature covers critical fields for tamper detection.
    """
    __tablename__ = "audit_logs"

    id            = Column(String, primary_key=True, default=_uuid)
    timestamp     = Column(DateTime(timezone=True), default=_now, nullable=False)

    # Who
    user_id       = Column(String, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    user_role     = Column(String(32))
    ip_address    = Column(String(45))           # IPv4/IPv6 — not PHI
    user_agent    = Column(String(256))

    # What
    action        = Column(String(64), nullable=False)  # CREATE/READ/UPDATE/AI_INFERENCE/ALERT/LOGIN
    resource_type = Column(String(64))                  # e.g. "patient", "vital_record"
    resource_id   = Column(String(36))

    # Patient context (nullable for non-patient actions)
    patient_id    = Column(String, ForeignKey("patients.id", ondelete="SET NULL"), nullable=True)

    # Detail
    description   = Column(Text)
    status_code   = Column(Integer)           # HTTP status if applicable
    success       = Column(Boolean, default=True)

    # Tamper detection — HMAC-SHA256 of (id + timestamp + user_id + action + resource_id)
    integrity_sig = Column(String(64))

    # Relationships
    user          = relationship("User",    back_populates="audit_logs")
    patient       = relationship("Patient", back_populates="audit_logs")

    __table_args__ = (
        Index("ix_audit_logs_timestamp", "timestamp"),
        Index("ix_audit_logs_user_action", "user_id", "action"),
        Index("ix_audit_logs_patient", "patient_id"),
    )


# ── RobotStatus ───────────────────────────────────────────────────────────────

# ── Medication ────────────────────────────────────────────────────────────────

class MedStatus(str, enum.Enum):
    ACTIVE        = "active"
    COMPLETED     = "completed"
    DISCONTINUED  = "discontinued"
    ON_HOLD       = "on_hold"


class MedRoute(str, enum.Enum):
    ORAL      = "oral"
    IV        = "iv"
    IM        = "im"
    SUBCUT    = "subcut"
    TOPICAL   = "topical"
    INHALED   = "inhaled"
    OTHER     = "other"


class Medication(Base):
    """
    Medication order for a patient.
    Prescribed by a clinician; status tracks lifecycle from active → completed/discontinued.
    """
    __tablename__ = "medications"

    id              = Column(String, primary_key=True, default=_uuid)
    patient_id      = Column(String, ForeignKey("patients.id", ondelete="CASCADE"), nullable=False)
    medication_name = Column(String(256), nullable=False)
    dosage          = Column(String(64), nullable=False)   # e.g. "500 mg"
    route           = Column(SAEnum(MedRoute), nullable=False, default=MedRoute.ORAL)
    frequency       = Column(String(128), nullable=False)  # e.g. "every 8 hours"
    status          = Column(SAEnum(MedStatus), nullable=False, default=MedStatus.ACTIVE)
    prescribed_by   = Column(String, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    prescribed_at   = Column(DateTime(timezone=True), default=_now, nullable=False)
    start_date      = Column(DateTime(timezone=True))
    end_date        = Column(DateTime(timezone=True))
    notes           = Column(Text)
    created_at      = Column(DateTime(timezone=True), default=_now)
    updated_at      = Column(DateTime(timezone=True), default=_now, onupdate=_now)

    # Relationships
    patient         = relationship("Patient", back_populates="medications")
    prescriber      = relationship("User", foreign_keys=[prescribed_by])

    __table_args__ = (
        Index("ix_medications_patient_status", "patient_id", "status"),
    )


class RobotStatus(Base):
    """
    Heartbeat / telemetry record from each VitaBot hardware unit.
    """
    __tablename__ = "robot_status"

    id                = Column(String, primary_key=True, default=_uuid)
    unit_id           = Column(String(64), nullable=False, index=True)
    reported_at       = Column(DateTime(timezone=True), default=_now, nullable=False)
    firmware_version  = Column(String(32))
    battery_pct       = Column(Float)
    sensor_ok         = Column(Boolean, default=True)
    mobility_ok       = Column(Boolean, default=True)
    network_ok        = Column(Boolean, default=True)
    ai_engine_ok      = Column(Boolean, default=True)
    encryption_ok     = Column(Boolean, default=True)
    last_patient_id   = Column(String, nullable=True)
    uptime_seconds    = Column(Integer)
    extra_telemetry   = Column(JSON, default=dict)
