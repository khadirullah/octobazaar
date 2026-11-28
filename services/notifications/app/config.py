"""Settings read from environment variables, so the same code runs anywhere."""

import os
from dataclasses import dataclass


def _required(name: str) -> str:
    value = os.environ.get(name, "")
    if not value:
        raise RuntimeError(f"Missing environment variable {name}")
    return value


@dataclass(frozen=True)
class Settings:
    port: int
    internal_token: str
    kafka_brokers: str
    smtp_host: str
    smtp_port: int
    smtp_user: str
    smtp_password: str
    smtp_starttls: bool
    mail_from: str
    shop_url: str
    log_level: str

    @classmethod
    def from_env(cls) -> "Settings":
        return cls(
            port=int(os.environ.get("PORT", "8005")),
            internal_token=_required("INTERNAL_TOKEN"),
            kafka_brokers=_required("KAFKA_BROKERS"),
            smtp_host=_required("SMTP_HOST"),
            smtp_port=int(os.environ.get("SMTP_PORT", "1025")),
            smtp_user=os.environ.get("SMTP_USER", ""),
            smtp_password=os.environ.get("SMTP_PASSWORD", ""),
            smtp_starttls=os.environ.get("SMTP_STARTTLS", "false").lower() == "true",
            mail_from=os.environ.get("MAIL_FROM", "Octobazaar <no-reply@octobazaar.test>"),
            shop_url=os.environ.get("SHOP_URL", "http://localhost:5173").rstrip("/"),
            log_level=os.environ.get("LOG_LEVEL", "info").upper(),
        )
