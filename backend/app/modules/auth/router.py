from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.database import get_db
from app.core.deps import get_current_user
from app.core.ratelimit import login_rate_limit, refresh_rate_limit, register_rate_limit
from app.models.user import User
from app.modules.auth.service import AuthService
from app.schemas.common import LoginIn, Message, RegisterIn, TokenOut, UserOut

router = APIRouter(prefix="/auth", tags=["auth"])


def _set_auth_cookies(response: Response, tokens: dict) -> None:
    secure = settings.is_production
    response.set_cookie("access_token", tokens["access_token"], httponly=True, secure=secure, samesite="lax", max_age=settings.access_token_expire_minutes * 60)
    response.set_cookie("refresh_token", tokens["refresh_token"], httponly=True, secure=secure, samesite="lax", max_age=settings.refresh_token_expire_days * 86400, path="/api/v1/auth")


@router.post("/register", response_model=UserOut, status_code=201, dependencies=[Depends(register_rate_limit)])
async def register(data: RegisterIn, db: AsyncSession = Depends(get_db)):
    return await AuthService(db).register(data)


@router.post("/login", response_model=TokenOut, dependencies=[Depends(login_rate_limit)])
async def login(data: LoginIn, request: Request, response: Response, db: AsyncSession = Depends(get_db)):
    ip = request.client.host if request.client else None
    tokens = await AuthService(db).login(data, ip)
    _set_auth_cookies(response, tokens)
    return tokens


@router.post("/refresh", response_model=TokenOut, dependencies=[Depends(refresh_rate_limit)])
async def refresh(request: Request, response: Response, db: AsyncSession = Depends(get_db)):
    token = request.cookies.get("refresh_token") or (request.headers.get("Authorization", "")[7:] if request.headers.get("Authorization", "").lower().startswith("bearer ") else "")
    tokens = await AuthService(db).refresh(token)
    _set_auth_cookies(response, tokens)
    return tokens


@router.post("/logout", response_model=Message)
async def logout(response: Response):
    response.delete_cookie("access_token")
    response.delete_cookie("refresh_token", path="/api/v1/auth")
    return Message(detail="Logged out")


@router.get("/me", response_model=UserOut)
async def me(current_user: User = Depends(get_current_user)):
    return current_user
