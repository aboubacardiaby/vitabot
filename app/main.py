"""
VitaBot — Main FastAPI Application
HIPAA-compliant medical monitoring robot backend.

Security layers:
  - JWT Bearer authentication on all protected routes
  - Role-based access control (Admin / Physician / Nurse / Technician / Viewer)
  - Field-level AES encryption for all PHI at rest
  - HMAC-signed immutable audit trail
  - CORS, request ID injection, security headers middleware
  - No autonomous clinical actions — all AI output is advisory only
"""

import time
import uuid
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
import logging

from app.core.config import settings
from app.api.v1.router import api_router
from app.db.session import create_tables

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s — %(message)s")
logger = logging.getLogger("vitabot")


# ── Application Lifecycle ─────────────────────────────────────────────────────

@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("🤖 VitaBot API starting up...")
    await create_tables()
    logger.info("✅ Database tables verified.")
    yield
    logger.info("🛑 VitaBot API shutting down.")


# ── FastAPI Instance ──────────────────────────────────────────────────────────

app = FastAPI(
    title=settings.APP_NAME,
    version=settings.APP_VERSION,
    description=(
        "HIPAA-compliant backend for the VitaBot AI medical monitoring robot. "
        "Provides real-time vital sign ingestion, AI-powered differential analysis, "
        "clinical alert management, and immutable audit logging.\n\n"
        "**⚕️ All AI outputs are advisory — clinical decisions remain with licensed physicians.**"
    ),
    docs_url="/docs",
    redoc_url="/redoc",
    openapi_url="/openapi.json",
    lifespan=lifespan,
)


# ── CORS ──────────────────────────────────────────────────────────────────────

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    allow_headers=["Authorization", "Content-Type", "X-Request-ID"],
)


# ── Security Headers Middleware ───────────────────────────────────────────────

@app.middleware("http")
async def security_headers(request: Request, call_next):
    response: Response = await call_next(request)
    response.headers["X-Content-Type-Options"]    = "nosniff"
    response.headers["X-Frame-Options"]           = "DENY"
    response.headers["X-XSS-Protection"]          = "1; mode=block"
    response.headers["Strict-Transport-Security"] = "max-age=63072000; includeSubDomains"
    response.headers["Referrer-Policy"]           = "strict-origin-when-cross-origin"
    response.headers["Cache-Control"]             = "no-store"
    response.headers["Pragma"]                    = "no-cache"
    response.headers["X-Powered-By"]              = "VitaBot"
    return response


# ── Request ID & Timing Middleware ────────────────────────────────────────────

@app.middleware("http")
async def request_context(request: Request, call_next):
    request_id = request.headers.get("X-Request-ID", str(uuid.uuid4()))
    start = time.perf_counter()
    response = await call_next(request)
    duration = (time.perf_counter() - start) * 1000
    response.headers["X-Request-ID"]      = request_id
    response.headers["X-Response-Time"]   = f"{duration:.2f}ms"
    logger.info("%s %s %s %.1fms [%s]",
                request.method, request.url.path,
                response.status_code, duration, request_id)
    return response


# ── Global Exception Handler ──────────────────────────────────────────────────

@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    logger.exception("Unhandled exception for %s %s", request.method, request.url.path)
    return JSONResponse(
        status_code=500,
        content={"detail": "An internal error occurred. The incident has been logged."},
    )


# ── Routes ────────────────────────────────────────────────────────────────────

app.include_router(api_router)


@app.get("/", tags=["Health"])
async def root():
    return {
        "service": settings.APP_NAME,
        "version": settings.APP_VERSION,
        "status": "operational",
        "disclaimer": (
            "All AI outputs are advisory. Clinical decisions remain with licensed healthcare professionals."
        ),
    }


@app.get("/health", tags=["Health"])
async def health_check():
    """Kubernetes / load-balancer liveness probe."""
    return {
        "status": "healthy",
        "version": settings.APP_VERSION,
        "environment": settings.ENVIRONMENT,
    }


@app.get("/health/ready", tags=["Health"])
async def readiness_check():
    """Readiness probe — verifies DB connectivity."""
    from app.db.session import AsyncSessionLocal
    from sqlalchemy import text
    try:
        async with AsyncSessionLocal() as session:
            await session.execute(text("SELECT 1"))
        return {"status": "ready", "database": "connected"}
    except Exception as e:
        return JSONResponse(status_code=503, content={"status": "not ready", "error": str(e)})
