from uuid import uuid4

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.deps import get_current_user
from app.core.exceptions import NotFound
from app.models.user import Address, User
from app.schemas.common import AddressIn, AddressOut

router = APIRouter(prefix="/addresses", tags=["addresses"])


@router.get("", response_model=list[AddressOut])
async def list_addresses(db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    return (await db.execute(select(Address).where(Address.user_id == user.id).order_by(Address.is_default.desc()))).scalars().all()


@router.post("", response_model=AddressOut, status_code=201)
async def create_address(data: AddressIn, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    addr = Address(id=str(uuid4()), user_id=user.id, **data.model_dump())
    db.add(addr)
    await db.flush()
    return addr


@router.put("/{address_id}", response_model=AddressOut)
async def update_address(address_id: str, data: AddressIn, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    addr = await db.get(Address, address_id)
    if not addr or addr.user_id != user.id:
        raise NotFound("Address not found")
    for k, v in data.model_dump().items():
        setattr(addr, k, v)
    await db.flush()
    return addr


@router.delete("/{address_id}", status_code=204)
async def delete_address(address_id: str, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    addr = await db.get(Address, address_id)
    if not addr or addr.user_id != user.id:
        raise NotFound("Address not found")
    await db.delete(addr)
    await db.flush()
