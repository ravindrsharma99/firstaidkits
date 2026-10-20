import logging
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text

from app.api.v1.router import api_router
from app.core.config import settings
from app.core.database import engine
from app.core.middleware import RequestContextMiddleware, log_startup_banner, validate_production_settings

logging.basicConfig(
    level=logging.DEBUG if settings.debug else logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)
logger = logging.getLogger("firstaidpro")


@asynccontextmanager
async def lifespan(app: FastAPI):
    warnings = validate_production_settings()
    log_startup_banner(warnings)
    yield


app = FastAPI(
    title="FirstAid Pro API",
    version="1.0.0",
    description="Backend API for the FirstAid Pro first-aid kit e-commerce platform.",
    docs_url="/docs",
    redoc_url="/redoc",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.add_middleware(RequestContextMiddleware)

app.include_router(api_router, prefix=settings.api_v1_prefix)


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    # Never leak internals to the client.
    request_id = getattr(request.state, "request_id", None)
    logger.exception("Unhandled error on %s %s rid=%s", request.method, request.url.path, request_id)
    detail = "An internal error occurred" if settings.is_production else str(exc)
    return JSONResponse(
        status_code=500,
        content={"detail": detail, "request_id": request_id},
        headers={"X-Request-ID": request_id} if request_id else None,
    )


@app.get("/health", tags=["health"])
async def health():
    """Liveness probe — never touches the database."""
    return {
        "status": "ok",
        "env": settings.app_env,
        "version": app.version,
        "mock_couriers": settings.use_mock_couriers,
        "mock_payments": settings.use_mock_payments,
    }


@app.get("/readyz", tags=["health"])
async def readiness():
    """Readiness probe — verifies the database is reachable.

    Returns 503 while the database is down so a load balancer stops sending
    traffic instead of serving 500s.
    """
    try:
        async with engine.connect() as conn:
            await conn.execute(text("SELECT 1"))
    except Exception:
        logger.exception("Readiness check failed: database unreachable")
        return JSONResponse(
            status_code=503,
            content={"status": "unavailable", "database": "down", "env": settings.app_env},
        )
    return {"status": "ready", "database": "up", "env": settings.app_env, "version": app.version}
