"""
VitaBot — Sample Data Seed Script
Creates a physician user, 3 patients, vitals history, and medications via the live API.
Run with: python scripts/seed.py
Requires the FastAPI backend to be running on localhost:8000.
"""

import json
import math
import random
import sys
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone

BASE = "http://localhost:8000/api/v1"
random.seed(42)


# ── HTTP helpers ──────────────────────────────────────────────────────────────

def _req(method, path, body=None, token=None):
    url = BASE + path
    data = json.dumps(body).encode() if body is not None else None
    headers = {"Content-Type": "application/json", "Accept": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as e:
        msg = e.read().decode()
        print(f"  [!] {method} {path} -> HTTP {e.code}: {msg}")
        return None


def post(path, body, token=None):
    return _req("POST", path, body, token)


def get(path, token=None):
    return _req("GET", path, token=token)


def patch(path, body, token=None):
    return _req("PATCH", path, body, token)


# ── Auth helpers ──────────────────────────────────────────────────────────────

def register_or_skip(user):
    result = post("/auth/register", user)
    if result:
        print(f"  + Registered user: {user['username']}")
    return result


def login(username, password):
    result = post("/auth/login", {"username": username, "password": password})
    if not result:
        print(f"  [!] Login failed for {username}")
        sys.exit(1)
    print(f"  + Logged in as {username} (role: {result['role']})")
    return result["access_token"]


# ── Vital generators ──────────────────────────────────────────────────────────

def jitter(value, pct=0.05):
    """Add small random variation to a value."""
    return round(value * (1 + random.uniform(-pct, pct)), 1)


def make_vitals(patient_id, profile, hours_ago, bot="VitaBot-Unit-01"):
    """Generate one realistic vital snapshot for a patient profile."""
    t_offset = hours_ago  # noqa — used for cyclic drift
    drift = math.sin(t_offset * math.pi / 12)  # gentle diurnal variation

    hr    = jitter(profile["hr"]    + drift * profile.get("hr_drift",    3))
    spo2  = jitter(profile["spo2"]  + drift * profile.get("spo2_drift",  0.3))
    sbp   = jitter(profile["sbp"]   + drift * profile.get("sbp_drift",   5))
    dbp   = jitter(profile["dbp"]   + drift * profile.get("dbp_drift",   3))
    temp  = jitter(profile["temp"]  + drift * profile.get("temp_drift",  0.1))
    rr    = jitter(profile["rr"]    + drift * profile.get("rr_drift",    1))
    gluc  = jitter(profile["gluc"]  + drift * profile.get("gluc_drift",  5))
    pain  = max(0, min(10, profile["pain"] + random.randint(-1, 1)))

    return {
        "patient_id":       patient_id,
        "recorded_by_bot":  bot,
        "heart_rate":       max(30, hr),
        "spo2":             min(100, max(70, spo2)),
        "systolic_bp":      max(60, sbp),
        "diastolic_bp":     max(40, dbp),
        "body_temp_f":      max(95, min(106, temp)),
        "respiratory_rate": max(6, rr),
        "blood_glucose":    max(40, gluc),
        "pain_score":       pain,
        "qrs_duration_ms":  profile.get("qrs", 88) + random.uniform(-4, 4),
        "qtc_ms":           profile.get("qtc", 420) + random.uniform(-10, 10),
        "rhythm_label":     profile.get("rhythm", "Normal Sinus Rhythm"),
        "sensor_quality":   round(random.uniform(0.88, 1.0), 2),
        "artifact_flagged": random.random() < 0.04,
    }


# ── Patients and their clinical profiles ─────────────────────────────────────

PATIENTS = [
    {
        "create": {
            "mrn":           "MRN-2024-001",
            "first_name":    "James",
            "last_name":     "Holloway",
            "date_of_birth": "1966-04-12",
            "sex":           "M",
            "ward":          "ICU",
            "bed_number":    "ICU-3",
            "consent_signed": True,
        },
        "profile": {
            # Hypertensive cardiac patient — BP elevated, slight tachycardia
            "hr": 96, "hr_drift": 5,
            "spo2": 96, "spo2_drift": 0.5,
            "sbp": 158, "sbp_drift": 12,
            "dbp": 95,  "dbp_drift": 7,
            "temp": 98.9, "temp_drift": 0.2,
            "rr": 18, "rr_drift": 2,
            "gluc": 134, "gluc_drift": 15,
            "pain": 4,
            "qrs": 112, "qtc": 448,
            "rhythm": "Sinus Tachycardia",
        },
        "medications": [
            {
                "medication_name": "Metoprolol Succinate",
                "dosage": "50 mg",
                "route": "oral",
                "frequency": "Once daily",
                "notes": "For rate control — titrate up if HR remains >90",
            },
            {
                "medication_name": "Lisinopril",
                "dosage": "10 mg",
                "route": "oral",
                "frequency": "Once daily",
                "notes": "ACE inhibitor for hypertension management",
            },
            {
                "medication_name": "Aspirin",
                "dosage": "81 mg",
                "route": "oral",
                "frequency": "Once daily",
                "notes": "Antiplatelet — cardiac prophylaxis",
            },
        ],
    },
    {
        "create": {
            "mrn":           "MRN-2024-002",
            "first_name":    "Sofia",
            "last_name":     "Marchetti",
            "date_of_birth": "1990-09-28",
            "sex":           "F",
            "ward":          "Ward B",
            "bed_number":    "B-14",
            "consent_signed": True,
        },
        "profile": {
            # Post-op recovery — stable, mild fever, mild pain
            "hr": 82, "hr_drift": 4,
            "spo2": 98, "spo2_drift": 0.3,
            "sbp": 118, "sbp_drift": 6,
            "dbp": 74,  "dbp_drift": 4,
            "temp": 99.6, "temp_drift": 0.3,
            "rr": 15, "rr_drift": 1,
            "gluc": 108, "gluc_drift": 8,
            "pain": 5,
            "qrs": 84,  "qtc": 415,
            "rhythm": "Normal Sinus Rhythm",
        },
        "medications": [
            {
                "medication_name": "Cefazolin",
                "dosage": "1 g",
                "route": "iv",
                "frequency": "Every 8 hours",
                "notes": "Post-operative prophylactic antibiotic — Day 2",
            },
            {
                "medication_name": "Ketorolac",
                "dosage": "15 mg",
                "route": "iv",
                "frequency": "Every 6 hours PRN",
                "notes": "Post-op pain management — max 5 days",
            },
            {
                "medication_name": "Ondansetron",
                "dosage": "4 mg",
                "route": "iv",
                "frequency": "Every 8 hours PRN",
                "notes": "Anti-emetic for post-op nausea",
            },
        ],
    },
    {
        "create": {
            "mrn":           "MRN-2024-003",
            "first_name":    "Elijah",
            "last_name":     "Osei",
            "date_of_birth": "1952-02-07",
            "sex":           "M",
            "ward":          "Ward A",
            "bed_number":    "A-07",
            "consent_signed": True,
        },
        "profile": {
            # COPD exacerbation — low SpO2, high RR, mild tachycardia
            "hr": 104, "hr_drift": 6,
            "spo2": 90, "spo2_drift": 1.2,
            "sbp": 132, "sbp_drift": 8,
            "dbp": 80,  "dbp_drift": 5,
            "temp": 100.4, "temp_drift": 0.4,
            "rr": 26, "rr_drift": 3,
            "gluc": 118, "gluc_drift": 12,
            "pain": 3,
            "qrs": 90,  "qtc": 435,
            "rhythm": "Sinus Tachycardia",
        },
        "medications": [
            {
                "medication_name": "Salbutamol (Albuterol)",
                "dosage": "2.5 mg in 3 mL NS",
                "route": "inhaled",
                "frequency": "Every 4 hours",
                "notes": "Nebulised — COPD exacerbation bronchodilation",
            },
            {
                "medication_name": "Ipratropium Bromide",
                "dosage": "500 mcg",
                "route": "inhaled",
                "frequency": "Every 6 hours",
                "notes": "Anticholinergic bronchodilator",
            },
            {
                "medication_name": "Prednisolone",
                "dosage": "40 mg",
                "route": "oral",
                "frequency": "Once daily",
                "notes": "Systemic corticosteroid — 5-day course",
            },
            {
                "medication_name": "Doxycycline",
                "dosage": "100 mg",
                "route": "oral",
                "frequency": "Twice daily",
                "notes": "Antibiotic for suspected secondary infection",
            },
        ],
    },
]

PHYSICIAN = {
    "username":     "dr.carter",
    "email":        "carter@vitabot.health",
    "full_name":    "Dr. Eleanor Carter",
    "password":     "SecurePass1!",
    "role":         "physician",
    "department":   "Internal Medicine",
    "license_number": "MD-44821",
}


# ── Main ──────────────────────────────────────────────────────────────────────

def main():
    print("\n=== VitaBot Seed Script ===\n")

    # 1. Register physician (ignore 409 if already exists)
    print("[1] Setting up physician account...")
    register_or_skip(PHYSICIAN)
    token = login(PHYSICIAN["username"], PHYSICIAN["password"])

    # 2. Create patients
    print("\n[2] Creating patients...")
    patient_ids = []
    for p in PATIENTS:
        result = post("/patients", p["create"], token)
        if result:
            pid = result["id"]
            patient_ids.append(pid)
            name = f"{p['create']['first_name']} {p['create']['last_name']}"
            print(f"  + Patient created: {name} ({p['create']['mrn']}) -> id={pid[:8]}...")
        else:
            print(f"  [!] Skipping patient {p['create']['mrn']} — may already exist")
            # Try to find by listing patients
            listing = get("/patients", token)
            if listing:
                for existing in listing:
                    # We can't match by MRN from summary (no PHI), so skip if create failed
                    pass
            patient_ids.append(None)

    # 3. Record vitals — 24 snapshots over the past 24 hours (one per hour)
    print("\n[3] Recording vitals history...")
    for idx, (p_def, pid) in enumerate(zip(PATIENTS, patient_ids)):
        if not pid:
            print(f"  [!] Skipping vitals for patient index {idx} — no ID available")
            continue
        name = f"{p_def['create']['first_name']} {p_def['create']['last_name']}"
        print(f"  -> {name}:")
        for h in range(23, -1, -1):
            vitals = make_vitals(pid, p_def["profile"], hours_ago=h)
            result = post("/vitals", vitals, token)
            if result:
                alerts = result.get("alerts_triggered", 0)
                conf   = result.get("model_confidence", 0)
                print(f"     t-{h:02d}h: HR={vitals['heart_rate']:.0f} "
                      f"SpO2={vitals['spo2']:.1f}% "
                      f"BP={vitals['systolic_bp']:.0f}/{vitals['diastolic_bp']:.0f} "
                      f"| AI conf={conf:.0%} alerts={alerts}")
            else:
                print(f"     t-{h:02d}h: failed")

    # 4. Prescribe medications
    print("\n[4] Prescribing medications...")
    for p_def, pid in zip(PATIENTS, patient_ids):
        if not pid:
            continue
        name = f"{p_def['create']['first_name']} {p_def['create']['last_name']}"
        for med in p_def["medications"]:
            payload = {**med, "patient_id": pid}
            result = post("/medications", payload, token)
            if result:
                print(f"  + {name}: {med['medication_name']} {med['dosage']}")
            else:
                print(f"  [!] Failed to prescribe {med['medication_name']} for {name}")

    print("\n=== Seed complete ===")
    print(f"  Physician login: username=dr.carter  password=SecurePass1!")
    print(f"  {len([p for p in patient_ids if p])} patients seeded with 24h vitals + medications\n")


if __name__ == "__main__":
    main()
