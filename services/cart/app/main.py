"""The cart service. Holds each shopper's cart in Redis and prices it with live catalog data."""

import hmac
import logging
import time
from contextlib import asynccontextmanager

import httpx
import redis
from fastapi import Depends, FastAPI, Header, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response
from prometheus_client import CONTENT_TYPE_LATEST, generate_latest
from pydantic import BaseModel, Field
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.auth import CurrentUser, current_user
from app.cart_store import CartStore
from app.catalog import CatalogClient
from app.config import Settings
from app.errors import ApiError
from app.logging_setup import setup_logging
from app.metrics import CART_CHANGES, HTTP_DURATION, HTTP_REQUESTS

MAX_QUANTITY_PER_ITEM = 10

log = logging.getLogger("cart")


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings: Settings = app.state.settings
    # Tests put fakes on app.state before starting the app, so only build real clients when missing.
    if not hasattr(app.state, "store"):
        app.state.store = CartStore(redis.Redis.from_url(settings.redis_url, socket_timeout=3))
    if not hasattr(app.state, "catalog"):
        app.state.catalog = CatalogClient(settings.catalog_url, httpx.Client(timeout=5))
    log.info("cart is ready", extra={"port": settings.port})
    yield
    # Uvicorn stops taking new requests on SIGTERM and waits for running ones before this point.
    app.state.catalog.http.close()
    log.info("cart stopped")


settings = Settings.from_env()
setup_logging(settings.log_level)

app = FastAPI(title="Octobazaar cart", lifespan=lifespan, docs_url=None, redoc_url=None)
app.state.settings = settings


# ---------- Errors, always {"error": "..."} ----------


@app.exception_handler(ApiError)
async def handle_api_error(request: Request, error: ApiError):
    return JSONResponse(status_code=error.status, content={"error": error.message})


@app.exception_handler(StarletteHTTPException)
async def handle_http_error(request: Request, error: StarletteHTTPException):
    message = "Not found" if error.status_code == 404 else str(error.detail)
    return JSONResponse(status_code=error.status_code, content={"error": message})


@app.exception_handler(RequestValidationError)
async def handle_validation_error(request: Request, error: RequestValidationError):
    first = error.errors()[0]
    field = ".".join(str(part) for part in first["loc"] if part != "body")
    return JSONResponse(status_code=400, content={"error": f"{field}: {first['msg']}"})


@app.exception_handler(Exception)
async def handle_unexpected_error(request: Request, error: Exception):
    log.exception("request failed", extra={"path": request.url.path})
    return JSONResponse(status_code=500, content={"error": "Something went wrong"})


# ---------- Request metrics and logs ----------


@app.middleware("http")
async def record_request(request: Request, call_next):
    started = time.perf_counter()
    status = 500
    try:
        response = await call_next(request)
        status = response.status_code
        return response
    finally:
        seconds = time.perf_counter() - started
        route = request.scope.get("route")
        route_label = route.path if route else "unmatched"
        HTTP_REQUESTS.labels(request.method, route_label, str(status)).inc()
        HTTP_DURATION.labels(request.method, route_label).observe(seconds)
        if not request.url.path.startswith("/health") and request.url.path != "/metrics":
            log.info(
                "request",
                extra={
                    "method": request.method,
                    "path": request.url.path,
                    "status": status,
                    "duration_ms": round(seconds * 1000, 1),
                },
            )


# ---------- Health and metrics ----------


@app.get("/health/live")
def live():
    return {"status": "ok"}


@app.get("/health/ready")
def ready(request: Request):
    try:
        request.app.state.store.ping()
    except redis.RedisError as error:
        return JSONResponse(status_code=503, content={"status": "not ready", "redis": str(error)})
    return {"status": "ok", "redis": "ok"}


@app.get("/metrics")
def metrics():
    return Response(generate_latest(), media_type=CONTENT_TYPE_LATEST)


# ---------- Cart ----------


class SetQuantity(BaseModel):
    quantity: int = Field(ge=0, le=MAX_QUANTITY_PER_ITEM)


def get_store(request: Request) -> CartStore:
    return request.app.state.store


def get_catalog(request: Request) -> CatalogClient:
    return request.app.state.catalog


def build_cart(user_id: str, store: CartStore, catalog: CatalogClient) -> dict:
    """Reads the quantities from Redis and prices them with fresh catalog data."""
    quantities = store.get_quantities(user_id)
    products = catalog.get_products(sorted(quantities))

    # Catalog hides products instead of deleting them, so a missing id means
    # the product is truly gone. Drop it from the cart.
    gone = [product_id for product_id in quantities if product_id not in products]
    store.remove(user_id, *gone)

    items = []
    for product_id in sorted(quantities):
        product = products.get(product_id)
        if product is None:
            continue
        quantity = quantities[product_id]
        items.append(
            {
                "productId": product_id,
                "name": product["name"],
                "brand": product["brand"],
                "imageUrl": product["imageUrl"],
                "unitPricePaise": product["pricePaise"],
                "mrpPaise": product["mrpPaise"],
                "quantity": quantity,
                "lineTotalPaise": product["pricePaise"] * quantity,
                "stock": product["stock"],
                "active": product["active"],
                "available": product["active"] and product["stock"] >= quantity,
            }
        )

    return {
        "items": items,
        "itemCount": sum(item["quantity"] for item in items),
        "subtotalPaise": sum(item["lineTotalPaise"] for item in items),
    }


@app.get("/api/cart")
def read_cart(
    user: CurrentUser = Depends(current_user),
    store: CartStore = Depends(get_store),
    catalog: CatalogClient = Depends(get_catalog),
):
    return build_cart(user.id, store, catalog)


@app.put("/api/cart/items/{product_id}")
def set_item_quantity(
    product_id: str,
    body: SetQuantity,
    user: CurrentUser = Depends(current_user),
    store: CartStore = Depends(get_store),
    catalog: CatalogClient = Depends(get_catalog),
):
    if body.quantity == 0:
        store.remove(user.id, product_id)
        CART_CHANGES.labels("remove").inc()
        return build_cart(user.id, store, catalog)

    product = catalog.get_products([product_id]).get(product_id)
    if product is None or not product["active"]:
        raise ApiError(404, "Product not found")
    if product["stock"] < body.quantity:
        if product["stock"] == 0:
            raise ApiError(409, f"{product['name']} is out of stock")
        raise ApiError(409, f"Only {product['stock']} of {product['name']} left in stock")

    store.set_quantity(user.id, product_id, body.quantity)
    CART_CHANGES.labels("set").inc()
    log.info("cart item set", extra={"user_id": user.id, "product_id": product_id, "quantity": body.quantity})
    return build_cart(user.id, store, catalog)


@app.delete("/api/cart/items/{product_id}")
def remove_item(
    product_id: str,
    user: CurrentUser = Depends(current_user),
    store: CartStore = Depends(get_store),
    catalog: CatalogClient = Depends(get_catalog),
):
    store.remove(user.id, product_id)
    CART_CHANGES.labels("remove").inc()
    return build_cart(user.id, store, catalog)


@app.delete("/api/cart", status_code=204)
def clear_cart(user: CurrentUser = Depends(current_user), store: CartStore = Depends(get_store)):
    store.clear(user.id)
    CART_CHANGES.labels("clear").inc()
    return Response(status_code=204)


# ---------- Internal, for other services ----------


class ReturnedItem(BaseModel):
    productId: str = Field(min_length=1, max_length=40)
    quantity: int = Field(ge=1, le=MAX_QUANTITY_PER_ITEM)


class ReturnedItems(BaseModel):
    items: list[ReturnedItem] = Field(min_length=1, max_length=50)


@app.post("/internal/carts/{user_id}/items", status_code=204)
def put_items_back(
    user_id: str,
    body: ReturnedItems,
    request: Request,
    x_internal_token: str = Header(default=""),
    store: CartStore = Depends(get_store),
):
    """Orders calls this when a card is declined, because checkout already emptied the cart.

    Stock is not checked here. Catalog may not have put the order's stock back yet,
    and the cart checks stock again every time the shopper opens it.
    """
    if not hmac.compare_digest(x_internal_token, request.app.state.settings.internal_token):
        raise ApiError(401, "Wrong internal token")

    quantities: dict[str, int] = {}
    for item in body.items:
        quantities[item.productId] = quantities.get(item.productId, 0) + item.quantity
    store.add_quantities(user_id, quantities, MAX_QUANTITY_PER_ITEM)
    CART_CHANGES.labels("put_back").inc()
    log.info("items put back in the cart", extra={"user_id": user_id, "products": len(quantities)})
    return Response(status_code=204)
