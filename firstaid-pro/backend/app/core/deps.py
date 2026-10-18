from fastapi import Depends, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.exceptions import Forbidden, Unauthorized
from app.core.security import decode_token
from app.models.user import User, UserRole


def _extract_token(request: Request, cookie_name: str = "access_token") -> str | None:
    auth = request.headers.get("Authorization")
    if auth and auth.lower().startswith("bearer "):
        return auth[7:]
    return request.cookies.get(cookie_name)


async def get_current_user(
    request: Request, db: AsyncSession = Depends(get_db)
) -> User:
    token = _extract_token(request)
    if not token:
        raise Unauthorized()
    payload = decode_token(token, expected_type="access")
    if not payload:
        raise Unauthorized("Invalid or expired token")
    user_id = payload.get("sub")
    if not user_id:
        raise Unauthorized()
    result = await db.execute(select(User).where(User.id == str(user_id)))
    user = result.scalar_one_or_none()
    if not user or not user.is_active:
        raise Unauthorized("User account is inactive")
    return user


async def get_optional_user(
    request: Request, db: AsyncSession = Depends(get_db)
) -> User | None:
    """Like get_current_user but returns None instead of raising (guest-friendly)."""
    token = _extract_token(request)
    if not token:
        return None
    payload = decode_token(token, expected_type="access")
    if not payload or not payload.get("sub"):
        return None
    result = await db.execute(select(User).where(User.id == str(payload["sub"])))
    user = result.scalar_one_or_none()
    if not user or not user.is_active:
        return None
    return user


def require_roles(*roles: UserRole):
    """Dependency factory restricting access to the given roles."""

    async def _checker(current_user: User = Depends(get_current_user)) -> User:
        if current_user.role not in roles:
            raise Forbidden("Insufficient permissions")
        return current_user

    return _checker


require_admin = require_roles(UserRole.ADMIN)
require_staff = require_roles(UserRole.ADMIN, UserRole.STAFF)
require_reviewer = require_roles(
    UserRole.ADMIN, UserRole.STAFF, UserRole.PRESCRIPTION_REVIEWER
)
