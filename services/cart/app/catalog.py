"""Reads product details and stock from the catalog service."""

import logging

import httpx

from app.errors import ApiError

log = logging.getLogger(__name__)


class CatalogClient:
    def __init__(self, base_url: str, http: httpx.Client):
        self.base_url = base_url
        self.http = http

    def get_products(self, product_ids: list[str]) -> dict[str, dict]:
        """Returns the products found, keyed by product id. Hidden products are included."""
        if not product_ids:
            return {}
        try:
            response = self.http.get(
                f"{self.base_url}/api/catalog/products",
                params={"ids": ",".join(product_ids)},
            )
            response.raise_for_status()
        except httpx.HTTPError as error:
            log.error("catalog request failed", extra={"error_detail": str(error)})
            raise ApiError(503, "The product catalog is not reachable, try again soon")

        return {product["id"]: product for product in response.json()["items"]}
