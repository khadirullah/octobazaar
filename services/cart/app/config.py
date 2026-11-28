"""Settings for the cart service, read from environment variables."""

import os
from dataclasses import dataclass


def _required(name: str) -> str:
    value = os.environ.get(name)
    if not value:
        raise RuntimeError(f"Missing environment variable {name}")
    return value


@dataclass(frozen=True)
class Settings:
    port: int
    redis_url: str
    catalog_url: str
    jwt_secret: str
    internal_token: str
    log_level: str

    @classmethod
    def from_env(cls) -> "Settings":
        return cls(
            port=int(os.environ.get("PORT", "8002")),
            redis_url=_required("REDIS_URL"),
            catalog_url=_required("CATALOG_URL").rstrip("/"),
            jwt_secret=_required("JWT_SECRET"),
            internal_token=_required("INTERNAL_TOKEN"),
            log_level=os.environ.get("LOG_LEVEL", "info").upper(),
        )
