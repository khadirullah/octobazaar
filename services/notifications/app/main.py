"""The HTTP side of notifications: the OTP and support email routes, health checks and metrics.

The Kafka consumer runs in a background thread that starts and stops with the app.
"""

import hmac
import logging
import time
from contextlib import asynccontextmanager
from typing import Literal

from fastapi import FastAPI, Header, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from prometheus_client import CONTENT_TYPE_LATEST, generate_latest
from pydantic import BaseModel, Field, model_validator
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.responses import Response

from app import templates
from app.config import Settings
from app.consumer import OrderEventConsumer
from app.mailer import Mailer, MailError
from app.metrics import EMAILS_FAILED, EMAILS_SENT, HTTP_DURATION, HTTP_REQUESTS

log = logging.getLogger("notifications")


class OtpEmailRequest(BaseModel):
    to: str = Field(pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$", max_length=190)
    name: str = Field(default="", max_length=100)
    code: str = Field(pattern=r"^\d{6}$")
    purpose: Literal["VERIFY_EMAIL", "RESET_PASSWORD", "ADMIN_LOGIN", "CARD_PAYMENT"]
    expiresInMinutes: int = Field(default=5, ge=1, le=60)


class SupportEmailRequest(BaseModel):
    to: str = Field(pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$", max_length=190)
    name: str = Field(default="", max_length=100)
    ticketNumber: str = Field(pattern=r"^[1-9]\d{0,18}$")
    subject: str = Field(min_length=1, max_length=200)
    kind: Literal["STAFF_REPLY", "CLOSED"]
    message: str | None = Field(default=None, max_length=4000)
    closedBy: Literal["customer", "staff"] | None = None
    reopenDays: int = Field(default=14, ge=1, le=60)

    @model_validator(mode="after")
    def reply_needs_its_text(self):
        if self.kind == "STAFF_REPLY" and not (self.message or "").strip():
            raise ValueError("message is required for a STAFF_REPLY email")
        return self


def create_app(settings: Settings, mailer=None, start_consumer: bool = True) -> FastAPI:
    mailer = mailer or Mailer(settings)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        consumer = None
        if start_consumer:
            consumer = OrderEventConsumer(settings.kafka_brokers, mailer, settings.shop_url)
            consumer.start()
        app.state.consumer = consumer
        log.info("notifications started", extra={"port": settings.port})
        yield
        # Runs on SIGTERM. Let the consumer finish the message in hand and leave the group.
        if consumer is not None:
            consumer.stop()
            consumer.join(timeout=15)
        log.info("notifications stopped")

    app = FastAPI(title="Octobazaar notifications", lifespan=lifespan, docs_url=None, redoc_url=None)

    @app.middleware("http")
    async def track_requests(request: Request, call_next):
        started = time.perf_counter()
        response = await call_next(request)
        route = request.scope.get("route")
        route_path = route.path if route is not None else "unmatched"
        seconds = time.perf_counter() - started

        HTTP_REQUESTS.labels(request.method, route_path, str(response.status_code)).inc()
        HTTP_DURATION.labels(request.method, route_path).observe(seconds)
        if not route_path.startswith("/health") and route_path != "/metrics":
            log.info("request", extra={
                "method": request.method,
                "path": request.url.path,
                "status": response.status_code,
                "durationMs": round(seconds * 1000),
            })
        return response

    # Every error answers as {"error": "..."}, the same as the other services.
    @app.exception_handler(StarletteHTTPException)
    async def http_error(request: Request, error: StarletteHTTPException):
        return JSONResponse({"error": str(error.detail)}, status_code=error.status_code)

    @app.exception_handler(RequestValidationError)
    async def validation_error(request: Request, error: RequestValidationError):
        problems = []
        for problem in error.errors():
            field = ".".join(str(part) for part in problem["loc"] if part != "body")
            problems.append(f"{field}: {problem['msg']}" if field else problem["msg"])
        return JSONResponse({"error": "; ".join(problems)}, status_code=400)

    @app.get("/health/live")
    def live():
        return {"status": "ok"}

    @app.get("/health/ready")
    def ready(request: Request):
        consumer = request.app.state.consumer
        if start_consumer and (consumer is None or not consumer.is_alive()):
            return JSONResponse({"status": "not ready", "kafkaConsumer": "stopped"}, status_code=503)
        return {"status": "ok", "kafkaConsumer": "running" if consumer else "off"}

    @app.get("/metrics")
    def metrics():
        return Response(generate_latest(), media_type=CONTENT_TYPE_LATEST)

    # A plain def, so FastAPI runs the slow SMTP call in a worker thread.
    @app.post("/internal/emails/otp", status_code=202)
    def send_otp_email(body: OtpEmailRequest, x_internal_token: str = Header(default="")):
        if not hmac.compare_digest(x_internal_token, settings.internal_token):
            return JSONResponse({"error": "Internal calls only"}, status_code=401)

        subject, text = templates.otp_email(body.name, body.code, body.purpose, body.expiresInMinutes)
        try:
            mailer.send(body.to, subject, text)
        except MailError as error:
            EMAILS_FAILED.labels(kind=body.purpose).inc()
            log.error("otp email failed", extra={"purpose": body.purpose, "error": str(error)})
            return JSONResponse({"error": "The mail server did not accept the email"}, status_code=502)

        EMAILS_SENT.labels(kind=body.purpose).inc()
        # The code itself is never logged.
        log.info("otp email sent", extra={"purpose": body.purpose})
        return {"status": "sent"}

    # The support service calls this when staff reply to a ticket and when a ticket is closed.
    @app.post("/internal/emails/support", status_code=202)
    def send_support_email(body: SupportEmailRequest, x_internal_token: str = Header(default="")):
        if not hmac.compare_digest(x_internal_token, settings.internal_token):
            return JSONResponse({"error": "Internal calls only"}, status_code=401)

        kind = f"SUPPORT_{body.kind}"
        subject, text = templates.support_email(
            body.name,
            body.ticketNumber,
            body.subject,
            body.kind,
            settings.shop_url,
            message=body.message,
            closed_by=body.closedBy,
            reopen_days=body.reopenDays,
        )
        try:
            mailer.send(body.to, subject, text)
        except MailError as error:
            EMAILS_FAILED.labels(kind=kind).inc()
            log.error("support email failed", extra={"kind": kind, "ticketNumber": body.ticketNumber, "error": str(error)})
            return JSONResponse({"error": "The mail server did not accept the email"}, status_code=502)

        EMAILS_SENT.labels(kind=kind).inc()
        # The reply text is the customer's business, so only the kind and the ticket number are logged.
        log.info("support email sent", extra={"kind": kind, "ticketNumber": body.ticketNumber})
        return {"status": "sent"}

    return app
