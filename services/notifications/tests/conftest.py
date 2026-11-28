import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.mailer import MailError
from app.main import create_app

INTERNAL_TOKEN = "test-internal-token"


class FakeMailer:
    """Stands in for the SMTP server and keeps every email it is asked to send."""

    def __init__(self):
        self.sent = []
        self.fail = False

    def send(self, to: str, subject: str, body: str) -> None:
        if self.fail:
            raise MailError("connection refused")
        self.sent.append({"to": to, "subject": subject, "body": body})


@pytest.fixture
def settings() -> Settings:
    return Settings(
        port=8005,
        internal_token=INTERNAL_TOKEN,
        kafka_brokers="localhost:9092",
        smtp_host="localhost",
        smtp_port=1025,
        smtp_user="",
        smtp_password="",
        smtp_starttls=False,
        mail_from="Octobazaar <no-reply@octobazaar.test>",
        shop_url="https://shop.example.com",
        log_level="ERROR",
    )


@pytest.fixture
def mailer() -> FakeMailer:
    return FakeMailer()


@pytest.fixture
def client(settings, mailer):
    app = create_app(settings, mailer=mailer, start_consumer=False)
    with TestClient(app) as test_client:
        yield test_client
