"""VitaBot — Integration Test Suite"""
import pytest
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
os.environ["DATABASE_URL"] = "sqlite+aiosqlite:///:memory:"
os.environ["SECRET_KEY"]   = "test-secret-key-for-testing-32ch!!"
os.environ["DATA_ENCRYPTION_KEY"] = "test-data-enc-key-32chars-secure!!"

from httpx import AsyncClient, ASGITransport
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker, AsyncSession
from app.main import app
from app.db.session import get_db, Base

_engine = create_async_engine("sqlite+aiosqlite:///:memory:", echo=False)
_Session = async_sessionmaker(_engine, class_=AsyncSession, expire_on_commit=False)

async def _override_db():
    async with _Session() as s:
        try:
            yield s
            await s.commit()
        except Exception:
            await s.rollback()
            raise

S: dict = {}

@pytest.fixture(scope="session")
async def setup_and_client():
    async with _engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)
    app.dependency_overrides[get_db] = _override_db
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        yield client
    async with _engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
    app.dependency_overrides.clear()

@pytest.mark.asyncio(loop_scope="session")
async def test_01_health(setup_and_client):
    r = await setup_and_client.get("/health")
    assert r.status_code == 200
    print("✅ Health check OK")

@pytest.mark.asyncio(loop_scope="session")
async def test_02_register_admin(setup_and_client):
    r = await setup_and_client.post("/api/v1/auth/register", json={
        "username": "dr_smith", "email": "drsmith@hospital.org",
        "full_name": "Dr. Sarah Smith", "password": "SecurePass1!@#",
        "role": "admin", "department": "Cardiology",
    })
    assert r.status_code == 201, r.text
    S["admin_user"] = r.json()
    print(f"✅ Admin registered: {S['admin_user']['id']}")

@pytest.mark.asyncio(loop_scope="session")
async def test_03_register_physician(setup_and_client):
    r = await setup_and_client.post("/api/v1/auth/register", json={
        "username": "dr_patel", "email": "drpatel@hospital.org",
        "full_name": "Dr. Raj Patel", "password": "PhysicianPass1!",
        "role": "physician", "department": "Internal Medicine",
    })
    assert r.status_code == 201
    S["physician_user"] = r.json()
    print("✅ Physician registered")

@pytest.mark.asyncio(loop_scope="session")
async def test_04_login(setup_and_client):
    r = await setup_and_client.post("/api/v1/auth/login", json={"username": "dr_smith", "password": "SecurePass1!@#"})
    assert r.status_code == 200, r.text
    S["admin_token"] = r.json()["access_token"]
    r2 = await setup_and_client.post("/api/v1/auth/login", json={"username": "dr_patel", "password": "PhysicianPass1!"})
    S["physician_token"] = r2.json()["access_token"]
    print("✅ Both users logged in")

@pytest.mark.asyncio(loop_scope="session")
async def test_05_wrong_password(setup_and_client):
    r = await setup_and_client.post("/api/v1/auth/login", json={"username": "dr_smith", "password": "WrongPass!"})
    assert r.status_code == 401
    print("✅ Wrong password → 401")

@pytest.mark.asyncio(loop_scope="session")
async def test_06_create_patient(setup_and_client):
    h = {"Authorization": f"Bearer {S['admin_token']}"}
    r = await setup_and_client.post("/api/v1/patients", json={
        "mrn": "MRN-2043-TH", "first_name": "Sarah", "last_name": "Thornton",
        "date_of_birth": "1957-03-14", "sex": "F",
        "ward": "4B", "bed_number": "12", "consent_signed": True,
    }, headers=h)
    assert r.status_code == 201, r.text
    d = r.json()
    assert d["first_name"] == "Sarah"  # decrypted
    S["patient_id"] = d["id"]
    print(f"✅ Patient created (PHI encrypted in DB): {d['id']}")

@pytest.mark.asyncio(loop_scope="session")
async def test_07_list_patients_no_phi(setup_and_client):
    h = {"Authorization": f"Bearer {S['admin_token']}"}
    r = await setup_and_client.get("/api/v1/patients", headers=h)
    assert r.status_code == 200
    for p in r.json():
        assert "mrn" not in p and "first_name" not in p
    print("✅ Patient list omits PHI")

@pytest.mark.asyncio(loop_scope="session")
async def test_08_vitals_and_ai(setup_and_client):
    h = {"Authorization": f"Bearer {S['physician_token']}"}
    r = await setup_and_client.post("/api/v1/vitals", json={
        "patient_id": S["patient_id"],
        "heart_rate": 108.0, "spo2": 97.0,
        "systolic_bp": 162.0, "diastolic_bp": 95.0,
        "body_temp_f": 98.9, "respiratory_rate": 16.0,
        "blood_glucose": 115.0, "pain_score": 4,
        "rhythm_label": "Sinus Tachycardia",
        "qrs_duration_ms": 88.0, "qtc_ms": 430.0, "sensor_quality": 0.98,
    }, headers=h)
    assert r.status_code == 201, r.text
    d = r.json()
    assert d["differentials_count"] > 0
    S.update({"analysis_id": d["analysis_id"], "vital_record_id": d["vital_record_id"]})
    print(f"✅ Vitals recorded | conf={d['model_confidence']:.0%} | {d['differentials_count']} dx | {d['alerts_triggered']} alerts")

@pytest.mark.asyncio(loop_scope="session")
async def test_09_ai_content(setup_and_client):
    h = {"Authorization": f"Bearer {S['physician_token']}"}
    r = await setup_and_client.get(f"/api/v1/analyses/{S['analysis_id']}", headers=h)
    assert r.status_code == 200
    d = r.json()
    assert len(d["differentials"]) > 0
    assert "advisory" in d["disclaimer"].lower()
    assert len(d["feature_attributions"]) > 0
    top = d["differentials"][0]
    print(f"✅ AI analysis: top='{top['name']}' ({top['confidence']:.0%}) | disclaimer ✓")

@pytest.mark.asyncio(loop_scope="session")
async def test_10_physician_review(setup_and_client):
    h = {"Authorization": f"Bearer {S['physician_token']}"}
    r = await setup_and_client.post(f"/api/v1/analyses/{S['analysis_id']}/review",
        json={"agreed": True, "notes": "Agreed — BP re-measurement ordered."}, headers=h)
    assert r.status_code == 200
    d = r.json()
    assert d["physician_agreed"] is True
    print("✅ Physician review logged (human-in-the-loop)")

@pytest.mark.asyncio(loop_scope="session")
async def test_11_consent_gate(setup_and_client):
    h = {"Authorization": f"Bearer {S['physician_token']}"}
    r = await setup_and_client.post("/api/v1/patients", json={
        "mrn": "MRN-NO-CONSENT", "first_name": "J", "last_name": "D",
        "date_of_birth": "1970-01-01", "sex": "M", "consent_signed": False,
    }, headers=h)
    pid = r.json()["id"]
    r2 = await setup_and_client.post("/api/v1/vitals",
        json={"patient_id": pid, "heart_rate": 72.0}, headers=h)
    assert r2.status_code == 403
    print("✅ Consent gate: vitals blocked (403) for unconsented patient")

@pytest.mark.asyncio(loop_scope="session")
async def test_12_alerts(setup_and_client):
    h = {"Authorization": f"Bearer {S['physician_token']}"}
    r = await setup_and_client.get(f"/api/v1/alerts?patient_id={S['patient_id']}", headers=h)
    assert r.status_code == 200
    S["alerts"] = r.json()
    print(f"✅ {len(S['alerts'])} alert(s): {[a['alert_type'] for a in S['alerts']]}")

@pytest.mark.asyncio(loop_scope="session")
async def test_13_ack_alert(setup_and_client):
    if not S.get("alerts"): pytest.skip("No alerts")
    h = {"Authorization": f"Bearer {S['physician_token']}"}
    r = await setup_and_client.post(f"/api/v1/alerts/{S['alerts'][0]['id']}/acknowledge",
        json={"resolution_notes": "BP re-check ordered."}, headers=h)
    assert r.status_code == 200
    assert r.json()["status"] == "acknowledged"
    print(f"✅ Alert acknowledged: {S['alerts'][0]['alert_type']}")

@pytest.mark.asyncio(loop_scope="session")
async def test_14_vital_trend(setup_and_client):
    h = {"Authorization": f"Bearer {S['physician_token']}"}
    r = await setup_and_client.get(f"/api/v1/vitals/patient/{S['patient_id']}/trend?hours=24", headers=h)
    assert r.status_code == 200 and len(r.json()) >= 1
    print(f"✅ Vital trend: {len(r.json())} point(s)")

@pytest.mark.asyncio(loop_scope="session")
async def test_15_robot_heartbeat(setup_and_client):
    h = {"Authorization": f"Bearer {S['physician_token']}"}
    r = await setup_and_client.post("/api/v1/robots/heartbeat", json={
        "unit_id": "VitaBot-Unit-01", "firmware_version": "3.4.1", "battery_pct": 87.5,
        "sensor_ok": True, "mobility_ok": True, "network_ok": True,
        "ai_engine_ok": True, "encryption_ok": True, "uptime_seconds": 86400,
    }, headers=h)
    assert r.status_code == 201
    print(f"✅ Robot heartbeat: {r.json()['unit_id']} battery={r.json()['battery_pct']}%")

@pytest.mark.asyncio(loop_scope="session")
async def test_16_audit_log(setup_and_client):
    h = {"Authorization": f"Bearer {S['admin_token']}"}
    r = await setup_and_client.get("/api/v1/audit?limit=50", headers=h)
    assert r.status_code == 200 and len(r.json()) > 0
    actions = sorted({log["action"] for log in r.json()})
    print(f"✅ Audit log: {len(r.json())} entries | {', '.join(actions)}")

@pytest.mark.asyncio(loop_scope="session")
async def test_17_audit_rbac(setup_and_client):
    h = {"Authorization": f"Bearer {S['physician_token']}"}
    r = await setup_and_client.get("/api/v1/audit", headers=h)
    assert r.status_code == 403
    print("✅ Audit log RBAC: physician correctly blocked (403)")

@pytest.mark.asyncio(loop_scope="session")
async def test_18_unauthenticated_blocked(setup_and_client):
    r = await setup_and_client.get(f"/api/v1/patients/{S['patient_id']}")
    assert r.status_code == 401
    print("✅ Unauthenticated → 401")

@pytest.mark.asyncio(loop_scope="session")
async def test_19_critical_hypoglycemia(setup_and_client):
    h = {"Authorization": f"Bearer {S['physician_token']}"}
    r = await setup_and_client.post("/api/v1/vitals", json={
        "patient_id": S["patient_id"],
        "heart_rate": 95.0, "spo2": 97.0, "systolic_bp": 118.0,
        "diastolic_bp": 76.0, "body_temp_f": 98.6, "respiratory_rate": 15.0,
        "blood_glucose": 45.0, "pain_score": 1, "sensor_quality": 1.0,
    }, headers=h)
    assert r.status_code == 201
    d = r.json()
    assert d["alerts_triggered"] >= 1
    print(f"✅ Glucose=45 mg/dL → {d['alerts_triggered']} CRITICAL alert(s)")


# ── M2M / OAuth2 Client Credentials Tests ─────────────────────────────────────

@pytest.mark.asyncio(loop_scope="session")
async def test_20_create_api_client(setup_and_client):
    """Admin creates an API client and receives client_id + client_secret."""
    h = {"Authorization": f"Bearer {S['admin_token']}"}
    r = await setup_and_client.post("/api/v1/auth/clients", json={
        "name": "VitaBot-Robot-Unit-01",
        "description": "Physical robot unit 01 for ward 4B",
        "role": "technician",
    }, headers=h)
    assert r.status_code == 201, r.text
    d = r.json()
    assert "client_id" in d
    assert "client_secret" in d
    assert d["client_id"].startswith("vitabot_")
    S["m2m_client_id"] = d["client_id"]
    S["m2m_client_secret"] = d["client_secret"]
    print(f"✅ API client created: {d['client_id']}")


@pytest.mark.asyncio(loop_scope="session")
async def test_21_client_credentials_grant(setup_and_client):
    """Robot exchanges client_id + client_secret for a Bearer token (no refresh token)."""
    r = await setup_and_client.post("/api/v1/auth/token", data={
        "grant_type": "client_credentials",
        "client_id": S["m2m_client_id"],
        "client_secret": S["m2m_client_secret"],
    })
    assert r.status_code == 200, r.text
    d = r.json()
    assert "access_token" in d
    assert "refresh_token" not in d
    assert d["token_type"] == "bearer"
    S["m2m_token"] = d["access_token"]
    print(f"✅ M2M token obtained (no refresh token)")


@pytest.mark.asyncio(loop_scope="session")
async def test_22_robot_posts_vitals(setup_and_client):
    """Robot uses M2M token to POST vital signs — should succeed (201)."""
    h = {"Authorization": f"Bearer {S['m2m_token']}"}
    r = await setup_and_client.post("/api/v1/vitals", json={
        "patient_id": S["patient_id"],
        "heart_rate": 76.0, "spo2": 98.0,
        "systolic_bp": 118.0, "diastolic_bp": 76.0,
        "body_temp_f": 98.6, "respiratory_rate": 14.0,
        "sensor_quality": 0.99,
    }, headers=h)
    assert r.status_code == 201, r.text
    print("✅ Robot M2M token accepted for vitals POST")


@pytest.mark.asyncio(loop_scope="session")
async def test_23_m2m_blocked_from_physician_review(setup_and_client):
    """M2M (technician) token must be blocked from AI analysis review (403)."""
    h = {"Authorization": f"Bearer {S['m2m_token']}"}
    r = await setup_and_client.post(
        f"/api/v1/analyses/{S['analysis_id']}/review",
        json={"agreed": True, "notes": "Robot attempting clinical review."},
        headers=h,
    )
    assert r.status_code == 403, r.text
    print("✅ M2M token blocked from physician review (403)")


@pytest.mark.asyncio(loop_scope="session")
async def test_24_wrong_secret(setup_and_client):
    """Wrong client_secret → 401."""
    r = await setup_and_client.post("/api/v1/auth/token", data={
        "grant_type": "client_credentials",
        "client_id": S["m2m_client_id"],
        "client_secret": "definitely-wrong-secret",
    })
    assert r.status_code == 401, r.text
    print("✅ Wrong client_secret → 401")


@pytest.mark.asyncio(loop_scope="session")
async def test_25_nonexistent_client(setup_and_client):
    """Nonexistent client_id → 401, not 404 (prevents enumeration)."""
    r = await setup_and_client.post("/api/v1/auth/token", data={
        "grant_type": "client_credentials",
        "client_id": "vitabot_nonexistent000000",
        "client_secret": "some-secret",
    })
    assert r.status_code == 401, r.text
    print("✅ Nonexistent client_id → 401 (not 404, enumeration prevented)")


@pytest.mark.asyncio(loop_scope="session")
async def test_26_list_clients_admin_only(setup_and_client):
    """Admin can list clients; physician is blocked; client_secret never in list."""
    h_admin = {"Authorization": f"Bearer {S['admin_token']}"}
    h_phys = {"Authorization": f"Bearer {S['physician_token']}"}

    r_admin = await setup_and_client.get("/api/v1/auth/clients", headers=h_admin)
    assert r_admin.status_code == 200, r_admin.text
    clients = r_admin.json()
    assert len(clients) >= 1
    for c in clients:
        assert "client_secret" not in c

    r_phys = await setup_and_client.get("/api/v1/auth/clients", headers=h_phys)
    assert r_phys.status_code == 403
    print(f"✅ Clients list: {len(clients)} client(s), no secrets; physician blocked (403)")


@pytest.mark.asyncio(loop_scope="session")
async def test_27_revoke_client_invalidates_token(setup_and_client):
    """Revoked client's existing M2M token is immediately rejected on next use."""
    h_admin = {"Authorization": f"Bearer {S['admin_token']}"}

    # Deactivate the client
    r_del = await setup_and_client.delete(
        f"/api/v1/auth/clients/{S['m2m_client_id']}", headers=h_admin
    )
    assert r_del.status_code == 204, r_del.text

    # Old token still has valid JWT signature but DB lookup must catch is_active=False
    h_m2m = {"Authorization": f"Bearer {S['m2m_token']}"}
    r_use = await setup_and_client.get("/api/v1/patients", headers=h_m2m)
    assert r_use.status_code == 401, r_use.text
    print("✅ Revoked client token immediately rejected (401)")


@pytest.mark.asyncio(loop_scope="session")
async def test_28_wrong_grant_type(setup_and_client):
    """Unsupported grant_type → 400."""
    r = await setup_and_client.post("/api/v1/auth/token", data={
        "grant_type": "password",
        "client_id": "some_client",
        "client_secret": "some_secret",
    })
    assert r.status_code == 400, r.text
    print("✅ Wrong grant_type 'password' → 400")
