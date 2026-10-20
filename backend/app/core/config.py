from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Environment-driven application settings.

    All secrets come from the environment (or .env in development). Nothing
    sensitive is ever hardcoded.
    """

    model_config = SettingsConfigDict(
        env_file=".env", env_file_encoding="utf-8", extra="ignore"
    )

    # --- Core ---
    app_name: str = "FirstAid Pro"
    app_env: str = Field("development", alias="APP_ENV")
    debug: bool = False
    api_v1_prefix: str = "/api/v1"

    # --- Security ---
    secret_key: str = "change-me-in-production"
    jwt_algorithm: str = "HS256"
    access_token_expire_minutes: int = 30
    refresh_token_expire_days: int = 7

    # --- Database ---
    database_url: str = "postgresql+asyncpg://postgres:postgres@localhost:5432/firstaidpro"
    # Keep well below the pool size Supabase's pooler allows for the compute
    # tier; a single Render instance only needs a handful of connections.
    db_pool_size: int = 5
    db_max_overflow: int = 5
    db_pool_recycle_seconds: int = 1800

    # --- Redis ---
    redis_url: str = "redis://localhost:6379/0"

    # --- Celery ---
    celery_broker_url: str = "redis://localhost:6379/1"
    celery_result_backend: str = "redis://localhost:6379/2"

    # --- CORS ---
    cors_origins: list[str] = ["http://localhost:3000"]

    # --- Payments (Razorpay) ---
    razorpay_key_id: str = ""
    razorpay_key_secret: str = ""
    razorpay_webhook_secret: str = ""

    # --- Shipping providers ---
    shiprocket_email: str = ""
    shiprocket_password: str = ""
    shiprocket_base_url: str = "https://apiv2.shiprocket.in/v1/external"
    delhivery_token: str = ""
    delhivery_base_url: str = "https://track.delhivery.com"
    delhivery_client: str = ""
    borzo_api_key: str = ""
    borzo_base_url: str = "https://api-bridge.borzo.com/api"

    # Ecom Express (tier-2/3 coverage). Rates are contractual (no public rate
    # API) so the adapter only returns quotes when a rate card is added later;
    # serviceability/tracking use the documented API v2 paths.
    ecom_express_api_key: str = ""
    ecom_express_username: str = ""
    ecom_express_base_url: str = "https://api.ecomexpress.in"
    # Manifesting needs the merchant contract provisioned; off by default so a
    # misconfiguration can never push a half-built shipment to the courier.
    ecom_express_manifest_enabled: bool = False

    # Use realistic mock adapters unless explicitly disabled. This keeps local
    # development working without live courier credentials.
    use_mock_couriers: bool = True
    use_mock_payments: bool = True

    # --- Storage (S3-compatible) ---
    s3_endpoint_url: str = ""
    s3_access_key: str = ""
    s3_secret_key: str = ""
    s3_bucket: str = "firstaidpro-private"
    s3_region: str = "ap-south-1"

    # --- Notifications ---
    # MOCK_NOTIFICATIONS=true (the default) routes every send through the
    # clearly-labelled MOCK adapters (mock_email / mock_sms) which only log.
    # Set to false to attempt real delivery — SMTP_* for email, MSG91_* for
    # SMS. When false and the relevant env vars are missing the app falls
    # back to the mock adapters with a warning (it never crashes).
    mock_notifications: bool = True
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_from: str = ""
    msg91_sender_id: str = ""
    msg91_api_key: str = ""
    msg91_base_url: str = "https://control.msg91.com/api/v5/sms"
    sms_provider_api_key: str = ""
    whatsapp_api_key: str = ""
    notifications_enabled: bool = False

    # --- Business rules ---
    free_shipping_threshold: str = "400.00"
    default_currency: str = "INR"
    inventory_reservation_ttl_minutes: int = 15

    # --- Abuse protection (credential endpoints) ---
    rate_limit_enabled: bool = True
    rate_limit_window_seconds: int = 60
    login_rate_limit_per_minute: int = 10
    login_account_rate_limit: int = 5
    register_rate_limit_per_minute: int = 5
    refresh_rate_limit_per_minute: int = 30

    @property
    def is_production(self) -> bool:
        return self.app_env == "production"

    @property
    def razorpay_configured(self) -> bool:
        return bool(self.razorpay_key_id and self.razorpay_key_secret)


settings = Settings()
