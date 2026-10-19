"""Service layer for corporate bulk-quote requests."""

from uuid import uuid4

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.marketing import BulkQuoteRequest
from app.modules.marketing.schemas import CorporateQuoteIn


class CorporateQuoteService:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def create(self, data: CorporateQuoteIn, user_id: str | None = None) -> BulkQuoteRequest:
        quote = BulkQuoteRequest(
            id=str(uuid4()),
            user_id=user_id,
            contact_name=data.contact_name,
            company_name=data.company,
            email=data.email,
            phone=data.phone,
            gstin=data.gstin,
            requirements=data.requirements,
            quantity=data.quantity,
            estimated_budget=data.estimated_budget,
            status="pending",
        )
        self.db.add(quote)
        await self.db.flush()
        return quote
