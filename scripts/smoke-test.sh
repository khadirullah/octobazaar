#!/usr/bin/env bash
# Walks one customer and one admin through the whole shop and stops at the
# first step that does not behave. Run it after every deploy.
#
#   BASE_URL=http://shop.example.com MAILPIT_URL=http://mail.example.com \
#   ADMIN_EMAIL=admin@example.com ADMIN_PASSWORD=... scripts/smoke-test.sh
#
# It reads OTP codes from Mailpit's API, so the services must send mail to Mailpit.
# Without ADMIN_EMAIL the admin steps (shipping, delivery, return window, return) are skipped.
# Needs bash, curl and jq.

set -euo pipefail

BASE_URL="${BASE_URL:-http://localhost:5173}"
MAILPIT_URL="${MAILPIT_URL:-http://localhost:8025}"
ADMIN_EMAIL="${ADMIN_EMAIL:-}"
ADMIN_PASSWORD="${ADMIN_PASSWORD:-}"
WAIT_SECONDS="${WAIT_SECONDS:-30}"

PRODUCT_ID="MOB-1003"
CUSTOMER_EMAIL="smoke-$(date +%s)@example.com"
CUSTOMER_PASSWORD="smoke-test-password"

step=0
passed() { step=$((step + 1)); printf '  ok %2d  %s\n' "$step" "$1"; }
failed() { printf '\nFAILED: %s\n' "$1" >&2; exit 1; }

BODY_FILE=$(mktemp)
trap 'rm -f "$BODY_FILE"' EXIT

# api METHOD PATH [JSON_BODY] [TOKEN]
# Sets STATUS to the HTTP status code and BODY to the response body.
api() {
  local method="$1" path="$2" body="${3:-}" token="${4:-}"
  local args=(-sS -X "$method" -o "$BODY_FILE" -w '%{http_code}' -H 'Content-Type: application/json')
  [[ -n "$token" ]] && args+=(-H "Authorization: Bearer $token")
  [[ -n "$body" ]] && args+=(--data "$body")
  STATUS=$(curl "${args[@]}" "$BASE_URL$path") || failed "could not reach $BASE_URL$path"
  BODY=$(cat "$BODY_FILE")
}

# field JQ_FILTER prints one value from the last response.
field() {
  jq -r "$1" <<<"$BODY"
}

expect_status() {
  local want="$1" what="$2"
  [[ "$STATUS" == "$want" ]] || failed "$what returned HTTP $STATUS, expected $want: $BODY"
}

# The newest email Mailpit holds for an address, as its id.
latest_mail_id() {
  curl -sS "$MAILPIT_URL/api/v1/search?query=to:$1" | jq -r '.messages[0].ID // empty'
}

# Waits for a new email to arrive after the one given, then prints the
# 6-digit code inside it.
wait_for_code() {
  local address="$1" previous_id="$2" id=""
  for _ in $(seq "$WAIT_SECONDS"); do
    id=$(latest_mail_id "$address")
    if [[ -n "$id" && "$id" != "$previous_id" ]]; then
      curl -sS "$MAILPIT_URL/api/v1/message/$id" | jq -r '.Text' | grep -oE '\b[0-9]{6}\b' | head -1
      return
    fi
    sleep 1
  done
  failed "no new email for $address within $WAIT_SECONDS seconds"
}

# wait_for_order ORDER_ID TOKEN JQ_TEST DESCRIPTION
wait_for_order() {
  local order_id="$1" token="$2" test="$3" what="$4"
  for _ in $(seq "$WAIT_SECONDS"); do
    api GET "/api/orders/$order_id" "" "$token"
    if jq -e "$test" >/dev/null <<<"$BODY"; then
      return
    fi
    sleep 1
  done
  failed "order $order_id never reached $what. Last seen: $(jq -c '{status, refundStatus, failureReason}' <<<"$BODY")"
}

stock_of() {
  api GET "/api/catalog/products/$PRODUCT_ID"
  field '.stock'
}

wait_for_stock() {
  local want="$1" what="$2"
  for _ in $(seq "$WAIT_SECONDS"); do
    [[ $(stock_of) == "$want" ]] && return
    sleep 1
  done
  failed "stock is $(stock_of), expected $want $what"
}

# make_card_token TOKEN CARD_NUMBER sets CARD_TOKEN and CARD_STATUS.
make_card_token() {
  local token="$1" card="$2"
  api POST /api/payments/tokens \
    "{\"cardNumber\": \"$card\", \"expMonth\": 12, \"expYear\": $(( $(date +%Y) + 2 )), \"cvv\": \"123\", \"nameOnCard\": \"Smoke Test\"}" \
    "$token"
  expect_status 201 "making a card token for $card"
  CARD_TOKEN=$(field '.token')
  CARD_STATUS=$(field '.status')
}

# place_order TOKEN CARD_TOKEN sets ORDER_ID.
place_order() {
  api POST /api/orders "{\"addressId\": \"$ADDRESS_ID\", \"paymentToken\": \"$2\"}" "$1"
  expect_status 201 "placing the order"
  ORDER_ID=$(field '.id')
}

add_to_cart() {
  api PUT "/api/cart/items/$PRODUCT_ID" "{\"quantity\": $2}" "$1"
  expect_status 200 "adding to the cart"
}

echo "Smoke test against $BASE_URL"

# ---------- Catalog ----------
api GET /api/catalog/categories
expect_status 200 "listing categories"
[[ $(field 'length') == 3 ]] || failed "expected 3 categories, got $BODY"
passed "catalog lists 3 categories"

stock_before=$(stock_of)
[[ "$stock_before" =~ ^[0-9]+$ ]] || failed "could not read the stock of $PRODUCT_ID"
(( stock_before >= 3 )) || failed "$PRODUCT_ID needs at least 3 in stock, has $stock_before"
passed "$PRODUCT_ID has $stock_before in stock"

# ---------- Sign up and verify the email ----------
mail_before=$(latest_mail_id "$CUSTOMER_EMAIL")
api POST /api/users/register \
  "{\"name\": \"Smoke Test\", \"email\": \"$CUSTOMER_EMAIL\", \"password\": \"$CUSTOMER_PASSWORD\", \"phone\": \"9000000000\"}"
expect_status 201 "registering"
token=$(field '.token')
passed "registered $CUSTOMER_EMAIL"

code=$(wait_for_code "$CUSTOMER_EMAIL" "$mail_before")
[[ -n "$code" ]] || failed "no 6-digit code in the email to $CUSTOMER_EMAIL"
api POST /api/users/verify-email "{\"otp\": \"$code\"}" "$token"
expect_status 200 "verifying the email"
token=$(field '.token')
passed "verified the email with OTP $code from Mailpit"

api POST /api/users/login "{\"email\": \"$CUSTOMER_EMAIL\", \"password\": \"wrong-password\"}"
expect_status 401 "logging in with a wrong password"
api POST /api/users/login "{\"email\": \"$CUSTOMER_EMAIL\", \"password\": \"$CUSTOMER_PASSWORD\"}"
expect_status 200 "logging in"
token=$(field '.token')
passed "a wrong password is refused and the right one logs in"

api POST /api/users/me/addresses \
  '{"label": "Home", "fullName": "Smoke Test", "phone": "9000000000", "line1": "123 Demo Street", "line2": "", "city": "Demo City", "state": "Karnataka", "pincode": "123456"}' \
  "$token"
expect_status 201 "adding an address"
ADDRESS_ID=$(field '.id')
passed "saved address $ADDRESS_ID"

# ---------- A card outside the test list is turned away ----------
api POST /api/payments/tokens \
  '{"cardNumber": "4111111111111111", "expMonth": 12, "expYear": 2099, "cvv": "123", "nameOnCard": "Smoke Test"}' \
  "$token"
expect_status 400 "using a card that is not a test card"
passed "a card outside the test list is refused: $(field '.error')"

# ---------- Pay, then cancel and get a refund ----------
add_to_cart "$token" 2
make_card_token "$token" 4242424242424242
place_order "$token" "$CARD_TOKEN"
wait_for_order "$ORDER_ID" "$token" '.status == "PAID"' "PAID"
passed "order $ORDER_ID paid with 4242 4242 4242 4242"

[[ $(stock_of) == $((stock_before - 2)) ]] || failed "stock did not go down by 2"
passed "stock went down by 2"

api GET /api/cart "" "$token"
[[ $(field '.itemCount') == 0 ]] || failed "the cart was not emptied after checkout"
passed "the cart is empty after checkout"

api POST "/api/orders/$ORDER_ID/cancel" '{"reason": "Changed my mind"}' "$token"
expect_status 200 "cancelling"
wait_for_order "$ORDER_ID" "$token" '.status == "CANCELLED" and .refundStatus == "REFUNDED"' "CANCELLED and REFUNDED"
passed "cancelled order $ORDER_ID and the refund went through"

wait_for_stock "$stock_before" "after the cancel"
passed "stock is back to $stock_before"

# ---------- A declined card ----------
add_to_cart "$token" 1
make_card_token "$token" 4000000000000002
place_order "$token" "$CARD_TOKEN"
wait_for_order "$ORDER_ID" "$token" '.status == "PAYMENT_FAILED"' "PAYMENT_FAILED"
passed "order $ORDER_ID failed with the declined card, reason: $(field '.failureReason')"

# Checkout emptied the cart, so orders puts the item back once it saves the failure.
in_cart=""
for _ in $(seq "$WAIT_SECONDS"); do
  api GET /api/cart "" "$token"
  in_cart=$(jq -r ".items[] | select(.productId == \"$PRODUCT_ID\") | .quantity" <<<"$BODY")
  [[ "$in_cart" == 1 ]] && break
  sleep 1
done
[[ "$in_cart" == 1 ]] || failed "the declined order's item never came back to the cart. The cart holds: $BODY"
passed "the declined order's item is back in the cart"

wait_for_stock "$stock_before" "after the failed payment"
passed "stock is back to $stock_before after the failed payment"

# ---------- The card that needs an OTP ----------
add_to_cart "$token" 1
mail_before=$(latest_mail_id "$CUSTOMER_EMAIL")
make_card_token "$token" "4000 0027 6000 3184"
[[ "$CARD_STATUS" == "OTP_REQUIRED" ]] || failed "the OTP card did not ask for an OTP, status $CARD_STATUS"
code=$(wait_for_code "$CUSTOMER_EMAIL" "$mail_before")
[[ -n "$code" ]] || failed "no 6-digit code in the email to $CUSTOMER_EMAIL"
api POST "/api/payments/tokens/$CARD_TOKEN/verify-otp" "{\"otp\": \"$code\"}" "$token"
expect_status 200 "entering the card OTP"
place_order "$token" "$CARD_TOKEN"
wait_for_order "$ORDER_ID" "$token" '.status == "PAID"' "PAID"
passed "order $ORDER_ID paid with the OTP card after code $code"

# ---------- Admin: ship, deliver, then a return ----------
if [[ -z "$ADMIN_EMAIL" ]]; then
  echo "  skip    admin steps, set ADMIN_EMAIL and ADMIN_PASSWORD to run them"
else
  mail_before=$(latest_mail_id "$ADMIN_EMAIL")
  api POST /api/users/login "{\"email\": \"$ADMIN_EMAIL\", \"password\": \"$ADMIN_PASSWORD\"}"
  expect_status 200 "admin login"
  [[ $(field '.otpRequired') == "true" ]] || failed "admin login did not ask for an OTP"
  code=$(wait_for_code "$ADMIN_EMAIL" "$mail_before")
  [[ -n "$code" ]] || failed "no 6-digit code in the email to $ADMIN_EMAIL"
  api POST /api/users/login/verify-otp "{\"email\": \"$ADMIN_EMAIL\", \"otp\": \"$code\"}"
  expect_status 200 "admin OTP"
  admin_token=$(field '.token')
  passed "admin logged in with OTP $code"

  # Shipping owns the parcel from here. It opens a shipment when the order is paid.
  shipment_id=""
  for _ in $(seq "$WAIT_SECONDS"); do
    api GET "/api/shipping/admin/shipments?status=READY_TO_SHIP&pageSize=100" "" "$admin_token"
    shipment_id=$(field ".items[] | select(.orderId == \"$ORDER_ID\") | .id")
    [[ -n "$shipment_id" ]] && break
    sleep 1
  done
  [[ -n "$shipment_id" ]] || failed "shipping never opened a shipment for order $ORDER_ID"
  passed "shipping opened shipment $shipment_id for order $ORDER_ID"

  api GET /api/shipping/admin/couriers "" "$admin_token"
  courier=$(field '.[0]')
  api POST "/api/shipping/admin/shipments/$shipment_id/ship" "{\"courier\": \"$courier\"}" "$admin_token"
  expect_status 200 "shipping the parcel"
  tracking=$(field '.trackingNumber')
  wait_for_order "$ORDER_ID" "$token" ".status == \"SHIPPED\" and .trackingNumber == \"$tracking\"" "SHIPPED with tracking number $tracking"
  api POST "/api/orders/$ORDER_ID/cancel" '{"reason": "Too late"}' "$token"
  expect_status 409 "cancelling a shipped order"
  passed "shipped with $courier, tracking $tracking, and a shipped order cannot be cancelled"

  api POST "/api/shipping/admin/shipments/$shipment_id/deliver" "" "$admin_token"
  expect_status 409 "delivering before it went out for delivery"
  api POST "/api/shipping/admin/shipments/$shipment_id/out-for-delivery" "" "$admin_token"
  expect_status 200 "marking out for delivery"
  wait_for_order "$ORDER_ID" "$token" '.status == "OUT_FOR_DELIVERY"' "OUT_FOR_DELIVERY"
  api POST "/api/shipping/admin/shipments/$shipment_id/deliver" "" "$admin_token"
  expect_status 200 "delivering"
  wait_for_order "$ORDER_ID" "$token" '.status == "DELIVERED" and .returnWindowEndsAt != null and .canReturn == true' "DELIVERED with a return window"
  passed "out for delivery, then delivered, return window ends $(field '.returnWindowEndsAt')"

  api GET /api/orders/admin/settings "" "$admin_token"
  expect_status 200 "reading the settings"
  window_days=$(field '.returnWindowDays')
  api PUT /api/orders/admin/settings "{\"returnWindowDays\": $window_days}" "$admin_token"
  expect_status 200 "saving the settings"
  api POST "/api/orders/admin/orders/$ORDER_ID/extend-return" '{"days": 3}' "$admin_token"
  expect_status 200 "extending the return window"
  passed "return window setting is $window_days days, and one order got 3 more days"

  # The deadline test tool exists only where orders runs with DEMO_TOOLS_ENABLED=true.
  demo_tools=$(api GET /api/orders/admin/settings "" "$admin_token"; field '.demoToolsEnabled')
  if [[ "$demo_tools" == "true" ]]; then
    api POST "/api/orders/admin/orders/$ORDER_ID/return-deadline" "{\"returnWindowEndsAt\": \"$(date -u +%Y-%m-%dT%H:%M:%SZ)\"}" "$admin_token"
    expect_status 200 "closing the return window with the test tool"
    [[ $(field '.canReturn') == "false" ]] || failed "the window did not close"
    api POST "/api/orders/$ORDER_ID/return" '{"reason": "Too late"}' "$token"
    expect_status 409 "asking for a return after the window closed"
    api POST "/api/orders/admin/orders/$ORDER_ID/return-deadline" "{\"returnWindowEndsAt\": \"$(date -u -d '+2 days' +%Y-%m-%dT%H:%M:%SZ)\"}" "$admin_token"
    expect_status 200 "opening the return window again"
    [[ $(field '.canReturn') == "true" ]] || failed "the window did not open again"
    passed "the test tool closed the window, a late return was refused, then it opened again"
  else
    echo "  skip    return deadline test tool, orders runs without DEMO_TOOLS_ENABLED"
  fi

  api POST "/api/orders/$ORDER_ID/return" '{"reason": "Wrong colour"}' "$token"
  expect_status 200 "asking for a return"
  api POST "/api/orders/admin/orders/$ORDER_ID/return/reject" '{"reason": "Photos show the tag removed"}' "$admin_token"
  expect_status 200 "rejecting the return"
  wait_for_order "$ORDER_ID" "$token" '.status == "DELIVERED" and .canReturn == true' "DELIVERED and still returnable after a rejection"
  passed "a rejected return leaves the window open, so the customer can ask again"

  api POST "/api/orders/$ORDER_ID/return" '{"reason": "Wrong colour, tag still on, photos attached"}' "$token"
  expect_status 200 "asking for a return a second time"
  [[ $(field '.returnRequests | length') == 2 ]] || failed "expected 2 return requests on order $ORDER_ID, got $(field '.returnRequests | length')"
  api POST "/api/orders/admin/orders/$ORDER_ID/return/approve" "" "$admin_token"
  expect_status 200 "approving the return"
  wait_for_order "$ORDER_ID" "$token" '.status == "RETURNED" and .refundStatus == "REFUNDED"' "RETURNED and REFUNDED"
  passed "return approved and refunded for order $ORDER_ID"

  wait_for_stock "$stock_before" "after the return"
  passed "stock is back to $stock_before after the return"
fi

# ---------- Emails ----------
mail_count=$(curl -sS "$MAILPIT_URL/api/v1/search?query=to:$CUSTOMER_EMAIL" | jq '.messages_count')
# Sign-up code, card code, and one email per order step. The admin steps add
# shipped, out for delivery, delivered, extended, two return requests, a rejection,
# an approval and the refund.
expected_mails=6
[[ -n "$ADMIN_EMAIL" ]] && expected_mails=16
[[ "${demo_tools:-false}" == "true" ]] && expected_mails=18
(( mail_count >= expected_mails )) || failed "expected at least $expected_mails emails to $CUSTOMER_EMAIL, found $mail_count"
passed "$mail_count emails reached $CUSTOMER_EMAIL in Mailpit"

echo "All $step checks passed."
