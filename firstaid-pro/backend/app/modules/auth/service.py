from datetime import datetime, timedelta, timezone
from uuid import uuid4

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.exceptions import BadRequest, Unauthorized
from app.core.security import (
    create_access_token,
    create_refresh_token,
    decode_token,
    hash_password,
    verify_password,
)
from app.models.enums import UserRole
from app.models.user import LoginAttempt, User
from app.schemas.common import LoginIn, RegisterIn

MAX_LOGIN_ATTEMPTS = 5
LOGIN_WINDOW = timedelta(minutes=15)


class AuthService:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def _recent_failures(self, email: str) -> int:
        since = datetime.now(timezone.utc) - LOGIN_WINDOW
        result = await self.db.execute(
            select(func.count())
            .select_from(LoginAttempt)
            .where(LoginAttempt.email == email, LoginAttempt.successful.is_(False), LoginAttempt.created_at >= since)
        )
        return result.scalar() or 0

    async def _record_attempt(self, email: str, ip: str | None, success: bool) -> None:
        self.db.add(LoginAttempt(id=str(uuid4()), email=email, ip_address=ip, successful=success))

    async def register(self, data: RegisterIn) -> User:
        existing = await self.db.execute(select(User).where(User.email == data.email.lower()))
        if existing.scalar_one_or_none():
            raise BadRequest("An account with this email already exists")
        user = User(
            id=str(uuid4()),
            email=data.email.lower(),
            full_name=data.full_name,
            phone=data.phone,
            hashed_password=hash_password(data.password),
            role=UserRole.CUSTOMER.value,
            marketing_consent=data.marketing_consent,
        )
        self.db.add(user)
        await self.db.flush()
        return user

    async def login(self, data: LoginIn, ip: str | None = None) -> dict:
        email = data.email.lower()
        if await self._recent_failures(email) >= MAX_LOGIN_ATTEMPTS:
            raise Unauthorized("Too many failed attempts. Please try again later.")
        result = await self.db.execute(select(User).where(User.email == email))
        user = result.scalar_one_or_none()
        if not user or not user.hashed_password or not verify_password(data.password, user.hashed_password):
            await self._record_attempt(email, ip, False)
            await self.db.flush()
            raise Unauthorized("Invalid email or password")
        if not user.is_active:
            await self._record_attempt(email, ip, False)
            await self.db.flush()
            raise Unauthorized("Account is deactivated")
        user.last_login_at = datetime.now(timezone.utc)
        await self._record_attempt(email, ip, True)
        await self.db.flush()
        return {
            "access_token": create_access_token(user.id, user.role),
            "refresh_token": create_refresh_token(user.id),
            "token_type": "bearer",
            "role": user.role,
            "user_id": user.id,
        }

    async def refresh(self, refresh_token: str) -> dict:
        payload = decode_token(refresh_token, expected_type="refresh")
        if not payload:
            raise Unauthorized("Invalid refresh token")
        user = await self.db.get(User, payload["sub"])
        if not user or not user.is_active:
            raise Unauthorized("Account is inactive")
        return {
            "access_token": create_access_token(user.id, user.role),
            "refresh_token": create_refresh_token(user.id),
            "token_type": "bearer",
            "role": user.role,
            "user_id": user.id,
        }
