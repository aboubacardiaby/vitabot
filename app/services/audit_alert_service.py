"""
VitaBot — Audit & Alert Services
HIPAA-compliant immutable audit logging and threshold-based clinical alert generation.
"""

from __future__ import annotations
from datetime import datetime, timezone
from typing import Optional, List
import hashlib

from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, desc

from app.models.models import AuditLog, Alert, VitalRecord, AlertSeverity, AlertStatus
from app.core.config import settings


# ─────────────────────────── Audit Service ───────────────────────────────────

class AuditService:
    """
    Creates immutable audit log entries for every data access and modification.
    Each entry is HMAC-signed to enable downstream tamper detection.
    """

    @staticmethod
    def _sign(entry_id: str, timestamp: str, user_id: str, action: str, resource_id: str) -> str:
        payload = f"{entry_id}|{timestamp}|{user_id}|{action}|{resource_id}"
        import hmac as hmac_mod
        return hmac_mod.new(
            settings.SECRET_KEY.encode(),
            payload.encode(),
            hashlib.sha256,
        ).hexdigest()

    @staticmethod
    async def log(
        db: AsyncSession,
        action: str,
        *,
        user_id: Optional[str] = None,
        user_role: Optional[str] = None,
        resource_type: Optional[str] = None,
        resource_id: Optional[str] = None,
        patient_id: Optional[str] = None,
        description: Optional[str] = None,
        ip_address: Optional[str] = None,
        user_agent: Optional[str] = None,
        status_code: Optional[int] = None,
        success: bool = True,
    ) -> AuditLog:
        """Write a single audit entry. This is the only public method of the service."""
        if not settings.ENABLE_AUDIT_LOGGING:
            return None

        import uuid
        entry_id = str(uuid.uuid4())
        ts = datetime.now(timezone.utc)

        sig = AuditService._sign(
            entry_id,
            ts.isoformat(),
            user_id or "",
            action,
            resource_id or "",
        )

        entry = AuditLog(
            id=entry_id,
            timestamp=ts,
            user_id=user_id,
            user_role=user_role,
            ip_address=ip_address,
            user_agent=user_agent,
            action=action,
            resource_type=resource_type,
            resource_id=resource_id,
            patient_id=patient_id,
            description=description,
            status_code=status_code,
            success=success,
            integrity_sig=sig,
        )
        db.add(entry)
        await db.flush()
        return entry


# ─────────────────────────── Alert Thresholds ────────────────────────────────

ALERT_RULES = [
    {
        "key": "heart_rate",
        "type": "TACHYCARDIA",
        "condition": lambda v: v is not None and v > 120,
        "severity": AlertSeverity.HIGH,
        "title": "Tachycardia Alert",
        "message_fn": lambda v: f"Heart rate {v:.0f} bpm exceeds critical threshold (120). Immediate assessment required.",
    },
    {
        "key": "heart_rate",
        "type": "BRADYCARDIA",
        "condition": lambda v: v is not None and v < 50,
        "severity": AlertSeverity.CRITICAL,
        "title": "Bradycardia Alert",
        "message_fn": lambda v: f"Heart rate {v:.0f} bpm critically low. Evaluate for haemodynamic compromise.",
    },
    {
        "key": "spo2",
        "type": "HYPOXEMIA",
        "condition": lambda v: v is not None and v < 90,
        "severity": AlertSeverity.CRITICAL,
        "title": "Critical Hypoxemia",
        "message_fn": lambda v: f"SpO₂ {v:.0f}% critically low. Supplemental oxygen and urgent respiratory assessment needed.",
    },
    {
        "key": "spo2",
        "type": "BORDERLINE_HYPOXEMIA",
        "condition": lambda v: v is not None and 90 <= v < 94,
        "severity": AlertSeverity.HIGH,
        "title": "Borderline Hypoxemia",
        "message_fn": lambda v: f"SpO₂ {v:.0f}% below normal range (95%). Monitor closely.",
    },
    {
        "key": "systolic_bp",
        "type": "HYPERTENSION",
        "condition": lambda v: v is not None and v > 160,
        "severity": AlertSeverity.HIGH,
        "title": "Hypertension Alert",
        "message_fn": lambda v: f"Systolic BP {v:.0f} mmHg critically elevated. Antihypertensive management review required.",
    },
    {
        "key": "systolic_bp",
        "type": "HYPOTENSION",
        "condition": lambda v: v is not None and v < 90,
        "severity": AlertSeverity.CRITICAL,
        "title": "Hypotension Alert",
        "message_fn": lambda v: f"Systolic BP {v:.0f} mmHg critically low. Evaluate for shock.",
    },
    {
        "key": "body_temp_f",
        "type": "HIGH_FEVER",
        "condition": lambda v: v is not None and v >= 103,
        "severity": AlertSeverity.HIGH,
        "title": "High Fever Alert",
        "message_fn": lambda v: f"Temperature {v:.1f}°F ≥ 103°F. Infectious/inflammatory aetiology requires urgent workup.",
    },
    {
        "key": "blood_glucose",
        "type": "HYPOGLYCEMIA",
        "condition": lambda v: v is not None and v < 60,
        "severity": AlertSeverity.CRITICAL,
        "title": "Critical Hypoglycemia",
        "message_fn": lambda v: f"Blood glucose {v:.0f} mg/dL critically low. Immediate glucose administration required.",
    },
    {
        "key": "blood_glucose",
        "type": "SEVERE_HYPERGLYCEMIA",
        "condition": lambda v: v is not None and v > 400,
        "severity": AlertSeverity.HIGH,
        "title": "Severe Hyperglycemia",
        "message_fn": lambda v: f"Blood glucose {v:.0f} mg/dL severely elevated. DKA/HHS assessment indicated.",
    },
    {
        "key": "respiratory_rate",
        "type": "TACHYPNEA",
        "condition": lambda v: v is not None and v > 25,
        "severity": AlertSeverity.HIGH,
        "title": "Tachypnea Alert",
        "message_fn": lambda v: f"Respiratory rate {v:.0f} breaths/min elevated. Assess respiratory distress.",
    },
]


class AlertService:
    """
    Evaluates a VitalRecord against threshold rules and persists Alert records.
    All alerts are advisory — no autonomous clinical action is taken.
    """

    @staticmethod
    async def evaluate_and_create(
        db: AsyncSession,
        vital_record: VitalRecord,
        patient_id: str,
    ) -> List[Alert]:
        """
        Run all alert rules against the provided vital record.
        Returns a list of newly created Alert objects.
        """
        new_alerts: List[Alert] = []
        vital_data = {
            "heart_rate":       vital_record.heart_rate,
            "spo2":             vital_record.spo2,
            "systolic_bp":      vital_record.systolic_bp,
            "diastolic_bp":     vital_record.diastolic_bp,
            "body_temp_f":      vital_record.body_temp_f,
            "respiratory_rate": vital_record.respiratory_rate,
            "blood_glucose":    vital_record.blood_glucose,
        }

        for rule in ALERT_RULES:
            value = vital_data.get(rule["key"])
            if not rule["condition"](value):
                continue

            alert = Alert(
                patient_id=patient_id,
                vital_record_id=vital_record.id,
                severity=rule["severity"],
                status=AlertStatus.PENDING,
                alert_type=rule["type"],
                title=rule["title"],
                message=rule["message_fn"](value),
                affected_vitals=[rule["key"]],
                notification_sent=False,
            )
            db.add(alert)
            new_alerts.append(alert)

        if new_alerts:
            await db.flush()

        return new_alerts
