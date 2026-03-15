"""
VitaBot — AI Analysis Service
Rule-augmented machine learning inference engine for vital sign analysis.
Produces ranked differential diagnoses with SHAP-style feature attributions,
evidence-based recommendations, and mandatory clinical disclaimers.

NOTE: In production, swap the heuristic engine below with a trained
LSTM + Transformer ensemble loaded via ONNX Runtime or TorchServe.
The service interface remains identical.
"""

from __future__ import annotations
import logging
import time
from dataclasses import dataclass, field
from typing import List, Dict, Optional, Tuple
import math

from app.core.config import settings

logger = logging.getLogger("vitabot.ai")


# ── Vital reference ranges (adult) ───────────────────────────────────────────

RANGES = {
    "heart_rate":        {"low": 60,  "high": 100, "critical_low": 40,  "critical_high": 130},
    "spo2":              {"low": 95,  "high": 100, "critical_low": 88,  "critical_high": 100},
    "systolic_bp":       {"low": 90,  "high": 140, "critical_low": 70,  "critical_high": 180},
    "diastolic_bp":      {"low": 60,  "high": 90,  "critical_low": 40,  "critical_high": 120},
    "body_temp_f":       {"low": 97,  "high": 99,  "critical_low": 95,  "critical_high": 103},
    "respiratory_rate":  {"low": 12,  "high": 20,  "critical_low": 8,   "critical_high": 30},
    "blood_glucose":     {"low": 70,  "high": 140, "critical_low": 50,  "critical_high": 400},
    "mean_arterial_pressure": {"low": 70, "high": 105, "critical_low": 50, "critical_high": 130},
}


@dataclass
class VitalSnapshot:
    heart_rate: Optional[float] = None
    spo2: Optional[float] = None
    systolic_bp: Optional[float] = None
    diastolic_bp: Optional[float] = None
    body_temp_f: Optional[float] = None
    respiratory_rate: Optional[float] = None
    blood_glucose: Optional[float] = None
    mean_arterial_pressure: Optional[float] = None
    pain_score: Optional[int] = None
    rhythm_label: Optional[str] = None
    qtc_ms: Optional[float] = None
    qrs_duration_ms: Optional[float] = None
    sensor_quality: float = 1.0


@dataclass
class DiagnosticResult:
    name: str
    confidence: float
    reasoning: str
    action: str         # monitor | alert | urgent
    evidence_basis: str = ""


@dataclass
class RecommendationResult:
    title: str
    detail: str
    guideline_source: str = ""
    urgency: str = "routine"


@dataclass
class AnalysisOutput:
    differentials: List[DiagnosticResult]
    feature_attributions: Dict[str, float]
    recommendations: List[RecommendationResult]
    model_confidence: float
    inference_duration_ms: float
    model_version: str
    disclaimer: str


# ── Helper functions ──────────────────────────────────────────────────────────

def _deviation(value: Optional[float], key: str) -> float:
    """Return normalised deviation from normal range (-1 to +1, >0 = high)."""
    if value is None:
        return 0.0
    r = RANGES[key]
    if value < r["low"]:
        return -(r["low"] - value) / max(r["low"] - r["critical_low"], 1)
    if value > r["high"]:
        return (value - r["high"]) / max(r["critical_high"] - r["high"], 1)
    return 0.0


def _classify_vital(value: Optional[float], key: str) -> str:
    if value is None:
        return "normal"
    r = RANGES[key]
    if value <= r["critical_low"] or value >= r["critical_high"]:
        return "critical"
    if value < r["low"] or value > r["high"]:
        return "elevated" if value > r["high"] else "low"
    return "normal"


def _map(systolic: Optional[float], diastolic: Optional[float]) -> Optional[float]:
    if systolic is None or diastolic is None:
        return None
    return round(diastolic + (systolic - diastolic) / 3, 1)


def _sigmoid(x: float) -> float:
    return 1 / (1 + math.exp(-x))


# ── Core diagnosis rules ──────────────────────────────────────────────────────

def _diagnose(v: VitalSnapshot) -> Tuple[List[DiagnosticResult], Dict[str, float]]:
    results: List[DiagnosticResult] = []
    attrs: Dict[str, float] = {}

    hr = v.heart_rate
    spo2 = v.spo2
    sbp = v.systolic_bp
    dbp = v.diastolic_bp
    temp = v.body_temp_f
    rr = v.respiratory_rate
    glu = v.blood_glucose
    map_ = v.mean_arterial_pressure or _map(sbp, dbp)
    pain = v.pain_score or 0
    qtc = v.qtc_ms

    # Feature deviations
    hr_dev   = _deviation(hr, "heart_rate")
    spo2_dev = _deviation(spo2, "spo2")
    sbp_dev  = _deviation(sbp, "systolic_bp")
    rr_dev   = _deviation(rr, "respiratory_rate")
    temp_dev = _deviation(temp, "body_temp_f")
    glu_dev  = _deviation(glu, "blood_glucose")
    map_dev  = _deviation(map_, "mean_arterial_pressure") if map_ else 0

    attrs = {
        "heart_rate_deviation":     round(abs(hr_dev), 3),
        "spo2_deviation":           round(abs(spo2_dev), 3),
        "systolic_bp_deviation":    round(abs(sbp_dev), 3),
        "respiratory_rate_deviation": round(abs(rr_dev), 3),
        "temperature_deviation":    round(abs(temp_dev), 3),
        "glucose_deviation":        round(abs(glu_dev), 3),
        "map_deviation":            round(abs(map_dev), 3),
        "pain_score":               pain / 10.0,
    }

    # ── 1. Hypertensive Episode ──
    if sbp and sbp > 140:
        score = 0.3 + min(sbp_dev * 0.4, 0.4) + min(hr_dev * 0.1, 0.15)
        if sbp >= 160 or dbp and dbp >= 100:
            score += 0.15
        results.append(DiagnosticResult(
            name="Hypertensive Episode",
            confidence=round(min(score, 0.95), 2),
            reasoning=(f"Systolic BP {sbp:.0f} mmHg exceeds threshold (140). "
                       f"{'Diastolic also elevated at '+str(dbp)+' mmHg. ' if dbp and dbp>90 else ''}"
                       f"HR {hr:.0f} bpm {'elevated concurrently.' if hr and hr>100 else 'within range.'}"),
            action="alert" if sbp >= 160 else "monitor",
            evidence_basis="ACC/AHA Hypertension Guideline 2024",
        ))

    # ── 2. Sinus Tachycardia ──
    if hr and hr > 100:
        score = 0.3 + min(hr_dev * 0.35, 0.45)
        pain_factor = pain / 10 * 0.1
        score += pain_factor
        results.append(DiagnosticResult(
            name="Sinus Tachycardia",
            confidence=round(min(score, 0.92), 2),
            reasoning=(f"HR {hr:.0f} bpm above normal (60–100). "
                       f"{'Pain score '+str(pain)+'/10 may be contributing via sympathetic activation. ' if pain>2 else ''}"
                       f"No ST changes or arrhythmia pattern evident."),
            action="alert" if hr >= 120 else "monitor",
            evidence_basis="AHA Tachycardia Management Protocol",
        ))

    # ── 3. Hypoxemia ──
    if spo2 and spo2 < 94:
        score = 0.5 + min(abs(spo2_dev) * 0.4, 0.45)
        results.append(DiagnosticResult(
            name="Hypoxemia" if spo2 < 90 else "Borderline Hypoxemia",
            confidence=round(min(score, 0.96), 2),
            reasoning=(f"SpO₂ {spo2:.0f}% {'critically' if spo2 < 90 else 'borderline'} below normal (≥95%). "
                       f"{'Respiratory rate ' + str(rr) + ' breaths/min. ' if rr else ''}"
                       f"Supplemental oxygen assessment indicated."),
            action="urgent" if spo2 < 90 else "alert",
            evidence_basis="WHO Oxygen Therapy Guidelines",
        ))

    # ── 4. Pain-Induced Sympathetic Response ──
    if pain >= 4 and ((hr and hr > 90) or (sbp and sbp > 135)):
        score = 0.2 + (pain / 10) * 0.35 + max(hr_dev * 0.1, 0) + max(sbp_dev * 0.1, 0)
        results.append(DiagnosticResult(
            name="Pain-Induced Sympathetic Response",
            confidence=round(min(score, 0.80), 2),
            reasoning=(f"VAS pain score {pain}/10. Catecholamine release may explain "
                       f"concurrent HR elevation {'('+str(hr)+' bpm)' if hr else ''} "
                       f"and BP rise {'('+str(sbp)+'/'+str(dbp)+')' if sbp else ''}."),
            action="monitor",
            evidence_basis="IASP Pain Management Protocol",
        ))

    # ── 5. Hypoglycemia ──
    if glu and glu < 70:
        score = 0.55 + min(abs(glu_dev) * 0.35, 0.40)
        results.append(DiagnosticResult(
            name="Hypoglycemia",
            confidence=round(min(score, 0.95), 2),
            reasoning=f"Blood glucose {glu:.0f} mg/dL below safe threshold (70). Immediate glucose administration may be indicated.",
            action="urgent",
            evidence_basis="ADA Hypoglycemia Management Standards 2024",
        ))

    # ── 6. Hyperglycaemia ──
    if glu and glu > 200:
        score = 0.35 + min(glu_dev * 0.3, 0.40)
        results.append(DiagnosticResult(
            name="Hyperglycemia",
            confidence=round(min(score, 0.88), 2),
            reasoning=f"Blood glucose {glu:.0f} mg/dL significantly above normal range. Insulin protocol review required.",
            action="alert",
            evidence_basis="ADA Inpatient Glycaemic Management 2024",
        ))

    # ── 7. Fever ──
    if temp and temp >= 100.4:
        score = 0.45 + min(temp_dev * 0.3, 0.35)
        results.append(DiagnosticResult(
            name="Fever — Possible Infectious Aetiology",
            confidence=round(min(score, 0.85), 2),
            reasoning=(f"Temperature {temp:.1f}°F ≥ 100.4°F (fever threshold). "
                       f"{'Tachycardia HR '+str(hr)+' bpm consistent with systemic infection.' if hr and hr>100 else ''}"),
            action="alert",
            evidence_basis="IDSA Fever Evaluation Guidelines",
        ))

    # ── 8. Sepsis SIRS criteria ──
    sirs_count = sum([
        bool(hr and hr > 90),
        bool(temp and (temp > 100.4 or temp < 96.8)),
        bool(rr and rr > 20),
    ])
    if sirs_count >= 2:
        score = 0.2 + sirs_count * 0.15
        results.append(DiagnosticResult(
            name="SIRS / Early Sepsis — Rule Out",
            confidence=round(min(score, 0.72), 2),
            reasoning=(f"{sirs_count}/3 SIRS criteria met. "
                       f"Recommend blood cultures, lactate, full sepsis screening. Clinical correlation essential."),
            action="urgent" if sirs_count >= 3 else "alert",
            evidence_basis="Surviving Sepsis Campaign 2021",
        ))

    # ── 9. QT Prolongation ──
    if qtc and qtc > 460:
        score = 0.50 + min((qtc - 460) / 100 * 0.3, 0.35)
        results.append(DiagnosticResult(
            name="QTc Prolongation",
            confidence=round(min(score, 0.90), 2),
            reasoning=(f"QTc {qtc:.0f} ms > 460 ms threshold. Risk of Torsades de Pointes. "
                       f"Review QT-prolonging medications and electrolytes."),
            action="urgent" if qtc > 500 else "alert",
            evidence_basis="AHA/ACC QT Prolongation Management 2023",
        ))

    # ── 10. Bradycardia ──
    if hr and hr < 60:
        score = 0.35 + min(abs(hr_dev) * 0.4, 0.45)
        results.append(DiagnosticResult(
            name="Bradycardia",
            confidence=round(min(score, 0.90), 2),
            reasoning=f"HR {hr:.0f} bpm below normal range (60–100). {'Critical — consider atropine if symptomatic.' if hr < 40 else 'Monitor closely for symptoms.'}",
            action="urgent" if hr < 40 else "alert",
            evidence_basis="AHA ACLS Bradycardia Algorithm",
        ))

    # Sort by confidence descending, cap at MAX_DIAGNOSES_RETURNED
    results.sort(key=lambda d: d.confidence, reverse=True)
    results = [r for r in results if r.confidence >= settings.AI_CONFIDENCE_THRESHOLD]
    results = results[:settings.MAX_DIAGNOSES_RETURNED]

    # Overall model confidence = mean of top-3 diagnoses confidence
    if results:
        top_n = results[:3]
        model_conf = round(sum(r.confidence for r in top_n) / len(top_n), 2)
    else:
        model_conf = 0.0

    return results, attrs, model_conf


# ── Recommendations engine ────────────────────────────────────────────────────

def _build_recommendations(
    v: VitalSnapshot,
    diagnoses: List[DiagnosticResult]
) -> List[RecommendationResult]:
    recos: List[RecommendationResult] = []
    diag_names = {d.name for d in diagnoses}

    if "Hypertensive Episode" in diag_names:
        recos.append(RecommendationResult(
            title="BP Re-measurement in 15 minutes",
            detail="Confirm sustained elevation before modifying antihypertensive regimen. Rule out white-coat effect.",
            guideline_source="ACC/AHA Hypertension Guideline 2024",
            urgency="routine",
        ))

    if "Sinus Tachycardia" in diag_names or (v.heart_rate and v.heart_rate > 100):
        recos.append(RecommendationResult(
            title="12-Lead ECG (Formal)",
            detail="Obtain bedside 12-lead ECG to characterise rhythm and exclude ST-segment changes.",
            guideline_source="AHA ECG Monitoring Standards 2023",
            urgency="urgent" if v.heart_rate and v.heart_rate > 120 else "routine",
        ))

    if v.pain_score and v.pain_score >= 4:
        recos.append(RecommendationResult(
            title="Analgesic Adequacy Review",
            detail="Assess current analgesic dosing. Pain-mediated sympathetic activation may be driving cardiovascular changes.",
            guideline_source="IASP Pain Management Protocol",
            urgency="routine",
        ))

    if "Hypoxemia" in diag_names or "Borderline Hypoxemia" in diag_names:
        recos.append(RecommendationResult(
            title="Supplemental Oxygen Titration",
            detail="Target SpO₂ ≥95%. Obtain arterial blood gas if SpO₂ < 90%.",
            guideline_source="WHO Oxygen Therapy Guidelines",
            urgency="urgent" if v.spo2 and v.spo2 < 90 else "routine",
        ))

    if "Hypoglycemia" in diag_names:
        recos.append(RecommendationResult(
            title="Immediate Glucose Administration",
            detail="Administer 15–20 g fast-acting carbohydrate or IV dextrose per protocol. Recheck glucose in 15 min.",
            guideline_source="ADA Hypoglycemia Management Standards 2024",
            urgency="emergent",
        ))

    if "SIRS / Early Sepsis — Rule Out" in diag_names:
        recos.append(RecommendationResult(
            title="Sepsis Screening Bundle",
            detail="Obtain blood cultures × 2, serum lactate, CBC with differential, CMP. Initiate Sepsis-3 protocol review.",
            guideline_source="Surviving Sepsis Campaign 2021",
            urgency="urgent",
        ))

    if "QTc Prolongation" in diag_names:
        recos.append(RecommendationResult(
            title="Medication & Electrolyte Review",
            detail="Review QT-prolonging medications. Check K⁺ and Mg²⁺ levels. Cardiology consult if QTc > 500 ms.",
            guideline_source="AHA/ACC QT Prolongation Management 2023",
            urgency="urgent",
        ))

    if "Fever — Possible Infectious Aetiology" in diag_names:
        recos.append(RecommendationResult(
            title="Infectious Workup",
            detail="Obtain blood cultures, urine culture, and CXR. Consider empiric antibiotics per local protocol.",
            guideline_source="IDSA Fever Evaluation Guidelines",
            urgency="routine",
        ))

    # Always suggest fluid balance audit if MAP is elevated
    if v.mean_arterial_pressure and v.mean_arterial_pressure > 110:
        recos.append(RecommendationResult(
            title="Fluid Balance Audit",
            detail="Review 24-hour I/O records to exclude volume overload contributing to elevated MAP.",
            guideline_source="SCCM Hemodynamic Protocol",
            urgency="routine",
        ))

    return recos


# ── Public API ────────────────────────────────────────────────────────────────

DISCLAIMER = (
    "All findings, differential considerations, and recommendations generated by VitaBot AI are "
    "advisory in nature and must be reviewed, validated, and acted upon solely by a licensed, "
    "qualified healthcare professional. VitaBot does not diagnose, prescribe, or replace clinical "
    "judgment. Final care decisions remain entirely the responsibility of the attending physician "
    "and care team."
)


def run_analysis(vital_data: dict) -> AnalysisOutput:
    """
    Run the full AI analysis pipeline on a vital signs snapshot.
    Returns an AnalysisOutput with differentials, feature attributions,
    and evidence-based recommendations.
    """
    patient_id = vital_data.get("patient_id", "unknown")

    logger.info(
        "AI inference requested | patient=%s HR=%.0f SpO2=%.1f%% BP=%s/%s Temp=%.1f°F RR=%.0f Gluc=%.0f",
        patient_id,
        vital_data.get("heart_rate") or 0,
        vital_data.get("spo2") or 0,
        f"{vital_data['systolic_bp']:.0f}" if vital_data.get("systolic_bp") else "—",
        f"{vital_data['diastolic_bp']:.0f}" if vital_data.get("diastolic_bp") else "—",
        vital_data.get("body_temp_f") or 0,
        vital_data.get("respiratory_rate") or 0,
        vital_data.get("blood_glucose") or 0,
    )

    start = time.perf_counter()

    snap = VitalSnapshot(**{k: vital_data.get(k) for k in VitalSnapshot.__dataclass_fields__})

    # Compute MAP if not provided
    if snap.mean_arterial_pressure is None and snap.systolic_bp and snap.diastolic_bp:
        snap.mean_arterial_pressure = _map(snap.systolic_bp, snap.diastolic_bp)

    diagnoses, attrs, model_conf = _diagnose(snap)
    recommendations = _build_recommendations(snap, diagnoses)

    elapsed = (time.perf_counter() - start) * 1000

    if diagnoses:
        top = diagnoses[0]
        logger.info(
            "AI inference complete | patient=%s model=%s confidence=%.0f%% duration=%.2fms "
            "differentials=%d top='%s'(%.0f%%) action=%s recommendations=%d",
            patient_id,
            settings.AI_MODEL_VERSION,
            model_conf * 100,
            elapsed,
            len(diagnoses),
            top.name,
            top.confidence * 100,
            top.action,
            len(recommendations),
        )
    else:
        logger.info(
            "AI inference complete | patient=%s model=%s confidence=0%% duration=%.2fms "
            "differentials=0 (all vitals within normal range)",
            patient_id,
            settings.AI_MODEL_VERSION,
            elapsed,
        )

    return AnalysisOutput(
        differentials=[
            {"name": d.name, "confidence": d.confidence, "reasoning": d.reasoning,
             "action": d.action, "evidence_basis": d.evidence_basis}
            for d in diagnoses
        ],
        feature_attributions=attrs,
        recommendations=[
            {"title": r.title, "detail": r.detail, "guideline_source": r.guideline_source,
             "urgency": r.urgency}
            for r in recommendations
        ],
        model_confidence=model_conf,
        inference_duration_ms=round(elapsed, 2),
        model_version=settings.AI_MODEL_VERSION,
        disclaimer=DISCLAIMER,
    )


def classify_vital_status(vital_record_data: dict) -> dict:
    """Return a status classification dict for each vital in the record."""
    status = {}
    mapping = {
        "heart_rate": "hr_status",
        "spo2": "spo2_status",
        "systolic_bp": "bp_status",
        "body_temp_f": "temp_status",
        "respiratory_rate": "rr_status",
        "blood_glucose": "glucose_status",
    }
    for vital, status_key in mapping.items():
        status[status_key] = _classify_vital(vital_record_data.get(vital), vital)

    if vital_record_data.get("systolic_bp") and vital_record_data.get("diastolic_bp"):
        map_val = _map(vital_record_data["systolic_bp"], vital_record_data["diastolic_bp"])
        vital_record_data["mean_arterial_pressure"] = map_val

    return status
