import logging
import os

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.v1.router import api_router
from app.core.config import settings

logging.basicConfig(
    level=logging.DEBUG if settings.debug else logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)
logger = logging.getLogger("firstaidpro")

app = FastAPI(
    title="FirstAid Pro API",
    version="1.0.0",
    description="Backend API for the FirstAid Pro first-aid kit e-commerce platform.",
    docs_url="/docs",
    redoc_url="/redoc",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(api_router, prefix=settings.api_v1_prefix)


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    # Never leak internals to the client.
    logger.exception("Unhandled error on %s %s", request.method, request.url.path)
    detail = "An internal error occurred" if settings.is_production else str(exc)
    return JSONResponse(status_code=500, content={"detail": detail})


@app.get("/health", tags=["health"])
async def health():
    return {"status": "ok", "env": settings.app_env, "mock_couriers": settings.use_mock_couriers, "mock_payments": settings.use_mock_payments}
