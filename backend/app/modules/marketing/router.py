from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.deps import get_optional_user
from app.models.user import User
from app.modules.marketing.schemas import CorporateQuoteIn, CorporateQuoteOut
from app.modules.marketing.service import CorporateQuoteService

router = APIRouter(prefix="/corporate", tags=["corporate"])


@router.post("/quote", response_model=CorporateQuoteOut, status_code=201)
async def request_corporate_quote(
    data: CorporateQuoteIn,
    db: AsyncSession = Depends(get_db),
    user: User | None = Depends(get_optional_user),
):
    """Accept a B2B quote request from the corporate page (auth optional)."""
    from fastapi import HTTPException

    from app.modules.settings.service import is_feature_enabled

    if not await is_feature_enabled(db, "corporate_quotes_enabled"):
        raise HTTPException(status_code=403, detail="Corporate quote requests are currently disabled.")
    quote = await CorporateQuoteService(db).create(data, user_id=user.id if user else None)
    return CorporateQuoteOut(
        id=quote.id,
        status=quote.status,
        message="Thank you — your quote request has been received. Our B2B team will respond within one business day.",
    )
