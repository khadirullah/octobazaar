from app.main import app
from tests.conftest import make_token


def test_a_new_cart_is_empty(client, auth, catalog):
    response = client.get("/api/cart", headers=auth)

    assert response.status_code == 200
    assert response.json() == {"items": [], "itemCount": 0, "subtotalPaise": 0}
    assert catalog.calls == 0


def test_adding_an_item_prices_it_from_the_catalog(client, auth):
    response = client.put("/api/cart/items/MOB-1001", json={"quantity": 2}, headers=auth)

    assert response.status_code == 200
    cart = response.json()
    assert cart["itemCount"] == 2
    assert cart["subtotalPaise"] == 4999800
    item = cart["items"][0]
    assert item["productId"] == "MOB-1001"
    assert item["unitPricePaise"] == 2499900
    assert item["lineTotalPaise"] == 4999800
    assert item["available"] is True


def test_setting_a_quantity_replaces_the_old_one(client, auth):
    client.put("/api/cart/items/MOB-1001", json={"quantity": 2}, headers=auth)
    cart = client.put("/api/cart/items/MOB-1001", json={"quantity": 1}, headers=auth).json()

    assert cart["itemCount"] == 1


def test_quantity_zero_removes_the_item(client, auth):
    client.put("/api/cart/items/MOB-1001", json={"quantity": 2}, headers=auth)
    cart = client.put("/api/cart/items/MOB-1001", json={"quantity": 0}, headers=auth).json()

    assert cart["items"] == []


def test_more_than_ten_is_rejected(client, auth):
    response = client.put("/api/cart/items/MOB-1001", json={"quantity": 11}, headers=auth)

    assert response.status_code == 400
    assert "quantity" in response.json()["error"]


def test_more_than_the_stock_is_rejected(client, auth):
    response = client.put("/api/cart/items/MOB-1001", json={"quantity": 4}, headers=auth)

    assert response.status_code == 409
    assert response.json() == {"error": "Only 3 of Zentro Nova 5G left in stock"}


def test_an_out_of_stock_product_cannot_be_added(client, auth):
    response = client.put("/api/cart/items/TV-2001", json={"quantity": 1}, headers=auth)

    assert response.status_code == 409
    assert response.json() == {"error": "Orbit 43 inch 4K is out of stock"}


def test_unknown_and_hidden_products_are_not_found(client, auth):
    unknown = client.put("/api/cart/items/MOB-9999", json={"quantity": 1}, headers=auth)
    hidden = client.put("/api/cart/items/FAS-3001", json={"quantity": 1}, headers=auth)

    assert unknown.status_code == 404
    assert hidden.status_code == 404
    assert unknown.json() == {"error": "Product not found"}


def test_an_item_whose_stock_dropped_is_marked_unavailable(client, auth, catalog):
    client.put("/api/cart/items/MOB-1001", json={"quantity": 3}, headers=auth)
    catalog.products["MOB-1001"]["stock"] = 1

    item = client.get("/api/cart", headers=auth).json()["items"][0]

    assert item["available"] is False
    assert item["stock"] == 1


def test_a_hidden_item_says_it_is_no_longer_sold(client, auth, catalog):
    client.put("/api/cart/items/MOB-1001", json={"quantity": 3}, headers=auth)
    catalog.products["MOB-1001"]["active"] = False
    catalog.products["MOB-1001"]["stock"] = 1

    item = client.get("/api/cart", headers=auth).json()["items"][0]

    assert item["active"] is False
    assert item["available"] is False


def test_a_price_change_shows_on_the_next_read(client, auth, catalog):
    client.put("/api/cart/items/MOB-1001", json={"quantity": 1}, headers=auth)
    catalog.products["MOB-1001"]["pricePaise"] = 2299900

    cart = client.get("/api/cart", headers=auth).json()

    assert cart["subtotalPaise"] == 2299900


def test_a_product_gone_from_the_catalog_drops_out_of_the_cart(client, auth, catalog):
    client.put("/api/cart/items/MOB-1001", json={"quantity": 1}, headers=auth)
    del catalog.products["MOB-1001"]

    cart = client.get("/api/cart", headers=auth).json()

    assert cart["items"] == []
    assert app.state.store.get_quantities("7") == {}


def test_delete_one_item(client, auth):
    client.put("/api/cart/items/MOB-1001", json={"quantity": 1}, headers=auth)
    cart = client.delete("/api/cart/items/MOB-1001", headers=auth).json()

    assert cart["items"] == []


def test_clearing_the_cart_returns_204(client, auth):
    client.put("/api/cart/items/MOB-1001", json={"quantity": 1}, headers=auth)

    response = client.delete("/api/cart", headers=auth)

    assert response.status_code == 204
    assert client.get("/api/cart", headers=auth).json()["items"] == []


def test_each_user_has_their_own_cart(client, auth):
    client.put("/api/cart/items/MOB-1001", json={"quantity": 1}, headers=auth)
    other_user = {"Authorization": f"Bearer {make_token(user_id='8')}"}

    assert client.get("/api/cart", headers=other_user).json()["items"] == []


def test_the_cart_never_expires(client, auth):
    redis = app.state.store.redis
    # Redis answers -1 for a key that exists and has no expiry.
    client.put("/api/cart/items/MOB-1001", json={"quantity": 2}, headers=auth)
    assert redis.ttl("cart:7") == -1

    client.put("/api/cart/items/MOB-1001", json={"quantity": 1}, headers=auth)
    client.post(
        "/internal/carts/7/items",
        json={"items": [{"productId": "FAS-3001", "quantity": 1}]},
        headers={"X-Internal-Token": "test-internal-token"},
    )
    client.delete("/api/cart/items/FAS-3001", headers=auth)
    assert redis.ttl("cart:7") == -1


def test_no_token_gets_401(client):
    response = client.get("/api/cart")

    assert response.status_code == 401
    assert response.json() == {"error": "Log in first"}


def test_a_bearer_header_with_nothing_after_it_counts_as_no_token(client):
    for header in ["Bearer", "Bearer ", "Bearer    "]:
        response = client.get("/api/cart", headers={"Authorization": header})

        assert response.status_code == 401
        assert response.json() == {"error": "Log in first"}


def test_a_token_signed_with_another_secret_gets_401(client):
    token = make_token(secret="some-other-secret-that-is-at-least-32-chars")
    response = client.get("/api/cart", headers={"Authorization": f"Bearer {token}"})

    assert response.status_code == 401


def test_an_expired_token_gets_401(client):
    token = make_token(expires_in=-60)
    response = client.get("/api/cart", headers={"Authorization": f"Bearer {token}"})

    assert response.status_code == 401


def test_catalog_down_gets_503(client, auth, catalog):
    client.put("/api/cart/items/MOB-1001", json={"quantity": 1}, headers=auth)
    catalog.down = True

    response = client.get("/api/cart", headers=auth)

    assert response.status_code == 503
    assert "catalog" in response.json()["error"]


def test_unknown_path_uses_the_error_shape(client):
    response = client.get("/api/nothing-here")

    assert response.status_code == 404
    assert response.json() == {"error": "Not found"}


def test_health_and_metrics(client, auth):
    client.get("/api/cart", headers=auth)

    assert client.get("/health/live").json() == {"status": "ok"}
    assert client.get("/health/ready").json() == {"status": "ok", "redis": "ok"}
    metrics = client.get("/metrics").text
    assert 'http_requests_total{method="GET",route="/api/cart",status="200"}' in metrics


INTERNAL = {"X-Internal-Token": "test-internal-token"}


def test_put_back_needs_the_internal_token(client):
    body = {"items": [{"productId": "MOB-1001", "quantity": 1}]}

    assert client.post("/internal/carts/7/items", json=body).status_code == 401
    wrong = client.post("/internal/carts/7/items", json=body, headers={"X-Internal-Token": "guess"})
    assert wrong.status_code == 401


def test_put_back_refills_an_empty_cart(client, auth):
    body = {"items": [{"productId": "MOB-1001", "quantity": 2}, {"productId": "TV-2001", "quantity": 1}]}

    response = client.post("/internal/carts/7/items", json=body, headers=INTERNAL)

    assert response.status_code == 204
    cart = client.get("/api/cart", headers=auth).json()
    assert {item["productId"]: item["quantity"] for item in cart["items"]} == {"MOB-1001": 2, "TV-2001": 1}


def test_put_back_adds_to_what_the_shopper_added_since(client, auth):
    client.put("/api/cart/items/MOB-1001", json={"quantity": 1}, headers=auth)
    body = {"items": [{"productId": "MOB-1001", "quantity": 2}]}

    client.post("/internal/carts/7/items", json=body, headers=INTERNAL)

    cart = client.get("/api/cart", headers=auth).json()
    assert cart["items"][0]["quantity"] == 3


def test_put_back_never_goes_above_the_item_limit(client, auth):
    client.put("/api/cart/items/MOB-1001", json={"quantity": 3}, headers=auth)
    body = {"items": [{"productId": "MOB-1001", "quantity": 9}, {"productId": "MOB-1001", "quantity": 1}]}

    client.post("/internal/carts/7/items", json=body, headers=INTERNAL)

    store = app.state.store
    assert store.get_quantities("7") == {"MOB-1001": 10}


def test_put_back_does_not_check_stock_and_the_cart_shows_it(client, auth):
    # TV-2001 has no stock left. It still goes back, and the cart marks it unavailable.
    client.post("/internal/carts/7/items", json={"items": [{"productId": "TV-2001", "quantity": 1}]}, headers=INTERNAL)

    item = client.get("/api/cart", headers=auth).json()["items"][0]
    assert item["productId"] == "TV-2001"
    assert item["available"] is False


def test_put_back_refuses_an_empty_list(client):
    response = client.post("/internal/carts/7/items", json={"items": []}, headers=INTERNAL)

    assert response.status_code == 400
