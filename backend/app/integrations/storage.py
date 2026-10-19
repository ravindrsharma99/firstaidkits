"""Private S3-compatible file storage for prescription documents.

Documents are stored in a PRIVATE bucket and accessed only via short-lived
presigned URLs issued after an authorization check. Never expose keys publicly.
When S3 credentials are absent, a local development fallback writes to disk so
the upload flow remains testable.
"""

from __future__ import annotations

import os
import uuid
from pathlib import Path

from app.core.config import settings

LOCAL_FALLBACK_DIR = Path("dev_uploads")
ALLOWED_TYPES = {"application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png"}
MAX_UPLOAD_BYTES = 8 * 1024 * 1024  # 8 MB


def _s3_client():
    import boto3

    return boto3.client(
        "s3",
        endpoint_url=settings.s3_endpoint_url or None,
        aws_access_key_id=settings.s3_access_key or None,
        aws_secret_access_key=settings.s3_secret_key or None,
        region_name=settings.s3_region,
    )


def validate_upload(content_type: str, size: int) -> str:
    if content_type not in ALLOWED_TYPES:
        raise ValueError("Only PDF, JPG, or PNG prescriptions are accepted")
    if size > MAX_UPLOAD_BYTES:
        raise ValueError("Prescription file exceeds the 8 MB limit")
    return ALLOWED_TYPES[content_type]


def store_prescription(user_id: str, content: bytes, content_type: str) -> str:
    ext = validate_upload(content_type, len(content))
    key = f"prescriptions/{user_id}/{uuid.uuid4().hex}.{ext}"
    if settings.s3_access_key:
        _s3_client().put_object(Bucket=settings.s3_bucket, Key=key, Body=content, ContentType=content_type)
    else:
        path = LOCAL_FALLBACK_DIR / key
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)
    return key


def presign_get_url(key: str, expires_seconds: int = 300) -> str | None:
    if settings.s3_access_key:
        return _s3_client().generate_presigned_url("get_object", Params={"Bucket": settings.s3_bucket, "Key": key}, ExpiresIn=expires_seconds)
    # Local dev fallback path (served by an authorized endpoint, not public).
    return f"/api/v1/prescriptions/document/{key}"
