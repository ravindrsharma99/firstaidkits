# Import all models so SQLAlchemy metadata is fully populated before create_all /
# alembic autogeneration.
from app.models.base import TimestampMixin, UUIDPkMixin, utcnow  # noqa: F401
from app.models.enums import (  # noqa: F401
    DeliveryMethod,
    OrderStatus,
    PaymentMethod,
    PaymentStatus,
    PrescriptionStatus,
    QuoteStatus,
    ReturnStatus,
    StockMovementType,
    UserRole,
)
from app.models.user import Address, AuditLog, LoginAttempt, User  # noqa: F401
from app.models.catalog import (  # noqa: F401
    Category,
    KitComponent,
    KitTemplate,
    Product,
    ProductFAQ,
    ProductImage,
    ProductVariant,
)
from app.models.inventory import (  # noqa: F401
    Inventory,
    InventoryReservation,
    ProductBatch,
    StockMovement,
    Warehouse,
)
from app.models.order import (  # noqa: F401
    Cart,
    CartItem,
    Order,
    OrderItem,
    OrderStatusHistory,
)
from app.models.shipping import (  # noqa: F401
    DeliveryQuote,
    DeliveryZone,
    PickupLocation,
    Shipment,
    ShipmentTrackingEvent,
    ShippingProvider,
)
from app.models.payment import Payment, PaymentEvent, Refund  # noqa: F401
from app.models.prescription import Prescription, PrescriptionReview  # noqa: F401
from app.models.marketing import (  # noqa: F401
    AdminSetting,
    Banner,
    BulkQuoteRequest,
    CorporateAccount,
    Coupon,
    CustomerReview,
    Notification,
    WishlistItem,
)
from app.models.returns import ReturnRequest  # noqa: F401
