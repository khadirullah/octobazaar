"""Keeps each shopper's cart in Redis.

The key cart:{userId} is a Redis hash of product id to quantity.
It has no expiry. A cart only belongs to a logged-in shopper, so it stays until
they check out or remove the items, however long that takes. Each cart is a few
ids and numbers, and there is never more than one per account.
"""

import redis


class CartStore:
    def __init__(self, client: redis.Redis):
        self.redis = client

    @staticmethod
    def _key(user_id: str) -> str:
        return f"cart:{user_id}"

    def get_quantities(self, user_id: str) -> dict[str, int]:
        raw = self.redis.hgetall(self._key(user_id))
        return {_text(product_id): int(quantity) for product_id, quantity in raw.items()}

    def set_quantity(self, user_id: str, product_id: str, quantity: int) -> None:
        self.redis.hset(self._key(user_id), product_id, quantity)

    def add_quantities(self, user_id: str, quantities: dict[str, int], limit: int) -> None:
        """Adds to what the cart already holds, so nothing the shopper added since is lost.
        No item goes above limit."""
        key = self._key(user_id)
        current = self.get_quantities(user_id)
        pipeline = self.redis.pipeline()
        for product_id, quantity in quantities.items():
            pipeline.hset(key, product_id, min(current.get(product_id, 0) + quantity, limit))
        pipeline.execute()

    def remove(self, user_id: str, *product_ids: str) -> None:
        if not product_ids:
            return
        self.redis.hdel(self._key(user_id), *product_ids)

    def clear(self, user_id: str) -> None:
        self.redis.delete(self._key(user_id))

    def ping(self) -> None:
        self.redis.ping()


def _text(value: bytes | str) -> str:
    return value.decode() if isinstance(value, bytes) else value
