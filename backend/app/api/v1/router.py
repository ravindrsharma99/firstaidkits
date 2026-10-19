from fastapi import APIRouter

from app.modules.admin.router import router as admin_router
from app.modules.auth.router import router as auth_router
from app.modules.cart.router import router as cart_router
from app.modules.catalog.admin_router import router as catalog_admin_router
from app.modules.catalog.router import catalog_router, router as products_router
from app.modules.checkout.router import router as checkout_router
from app.modules.fulfilment.router import router as fulfilment_router
from app.modules.marketing.admin_router import router as marketing_admin_router
from app.modules.marketing.router import router as corporate_router
from app.modules.orders.router import router as orders_router
from app.modules.payments.router import router as payments_router
from app.modules.prescriptions.router import router as prescriptions_router
from app.modules.reports.router import router as reports_router
from app.modules.returns.router import router as returns_router
from app.modules.reviews.admin_router import router as reviews_admin_router
from app.modules.reviews.router import router as reviews_router
from app.modules.settings.router import admin_router as settings_admin_router, public_router as site_router
from app.modules.shipping.router import router as shipping_router
from app.modules.users.admin_router import router as users_admin_router
from app.modules.users.router import router as users_router

api_router = APIRouter()
api_router.include_router(auth_router)
api_router.include_router(users_router)
api_router.include_router(products_router)
api_router.include_router(catalog_router)
api_router.include_router(cart_router)
api_router.include_router(checkout_router)
api_router.include_router(corporate_router)
api_router.include_router(orders_router)
api_router.include_router(payments_router)
api_router.include_router(shipping_router)
api_router.include_router(prescriptions_router)
api_router.include_router(reviews_router)
api_router.include_router(site_router)
api_router.include_router(settings_admin_router)
# The core admin router must be registered before the catalogue CRUD router so
# fixed paths like /admin/products/low-stock win over /admin/products/{id}.
api_router.include_router(admin_router)
api_router.include_router(fulfilment_router)
api_router.include_router(catalog_admin_router)
api_router.include_router(marketing_admin_router)
api_router.include_router(users_admin_router)
api_router.include_router(reviews_admin_router)
api_router.include_router(returns_router)
api_router.include_router(reports_router)
