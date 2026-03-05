"""VitaBot — API v1 Router"""

from fastapi import APIRouter
from app.api.v1.endpoints.auth import router as auth_router
from app.api.v1.endpoints.patients import router as patients_router
from app.api.v1.endpoints.vitals import router as vitals_router
from app.api.v1.endpoints.analysis_alerts import (
    ai_router, alert_router, audit_router, robot_router
)
from app.api.v1.endpoints.medications import router as medications_router
from app.api.v1.endpoints.clients import router as clients_router

api_router = APIRouter(prefix="/api/v1")

api_router.include_router(auth_router)
api_router.include_router(clients_router)
api_router.include_router(patients_router)
api_router.include_router(vitals_router)
api_router.include_router(ai_router)
api_router.include_router(alert_router)
api_router.include_router(audit_router)
api_router.include_router(robot_router)
api_router.include_router(medications_router)
