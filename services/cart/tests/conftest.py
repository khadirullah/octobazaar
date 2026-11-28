import os
import time

# The app reads its settings when it is imported, so set them first.
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")
os.environ.setdefault("CATALOG_URL", "http://catalog.test")
os.environ.setdefault("JWT_SECRET", "test-secret-that-is-at-least-32-characters-long")
os.environ.setdefault("INTERNAL_TOKEN", "test-internal-token")
os.environ.setdefault("LOG_LEVEL", "warning")

import fakeredis  # noqa: E402
import httpx  # noqa: E402
import jwt  # noqa: E402
import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.cart_store import CartStore  # noqa: E402
from app.catalog import CatalogClient  # noqa: E402
from app.main import app  # noqa: E402

PRODUCTS = {
    "MOB-1001": {
        "id": "MOB-1001",
        "name": "Zentro Nova 5G",
        "brand": "Zentro",
        "imageUrl": "/api/catalog/images/MOB-1001.svg",
        "pricePaise": 2499900,
        "mrpPaise": 2999900,
        "stock": 3,
        "active": True,
    },
    "TV-2001": {
        "id": "TV-2001",
        "name": "Orbit 43 inch 4K",
        "brand": "Orbit",
        "imageUrl": "/api/catalog/images/TV-2001.svg",
        "pricePaise": 2799000,
        "mrpPaise": 3499000,
        "stock": 0,
        "active": True,
    },
    "FAS-3001": {
        "id": "FAS-3001",
        "name": "Kavya cotton kurta",
        "brand": "Kavya",
        "imageUrl": "/api/catalog/images/FAS-3001.svg",
        "pricePaise": 99900,
        "mrpPaise": 149900,
        "stock": 50,
        "active": False,
    },
}


class FakeCatalog:
    """Answers GET /api/catalog/products?ids=... the way the catalog service does."""

    def __init__(self):
        self.products = {key: dict(value) for key, value in PRODUCTS.items()}
        self.calls = 0
        self.down = False

    def handle(self, request: httpx.Request) -> httpx.Response:
        self.calls += 1
        if self.down:
            return httpx.Response(503, json={"error": "down"})
        ids = request.url.params.get("ids", "").split(",")
        items = [self.products[product_id] for product_id in ids if product_id in self.products]
        return httpx.Response(200, json={"items": items})


@pytest.fixture
def catalog():
    return FakeCatalog()


@pytest.fixture
def client(catalog):
    app.state.store = CartStore(fakeredis.FakeRedis())
    http = httpx.Client(transport=httpx.MockTransport(catalog.handle))
    app.state.catalog = CatalogClient("http://catalog.test", http)
    with TestClient(app) as test_client:
        yield test_client


def make_token(user_id="7", secret=None, issuer="octobazaar-users", expires_in=3600):
    now = int(time.time())
    claims = {
        "sub": user_id,
        "email": "demo.customer@example.com",
        "name": "Demo Customer",
        "role": "customer",
        "emailVerified": True,
        "iss": issuer,
        "iat": now,
        "exp": now + expires_in,
    }
    return jwt.encode(claims, secret or os.environ["JWT_SECRET"], algorithm="HS256")


@pytest.fixture
def auth():
    return {"Authorization": f"Bearer {make_token()}"}
