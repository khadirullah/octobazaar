#!/usr/bin/env bash
# Walks one customer and one admin through the whole shop and stops at the
# first step that does not behave. Run it after every deploy.
#
#   BASE_URL=http://shop.example.com MAILPIT_URL=http://mail.example.com \
#   ADMIN_EMAIL=admin@example.com ADMIN_PASSWORD=... scripts/smoke-test.sh
#
# It reads OTP codes from Mailpit's API, so the services must send mail to Mailpit.
# Without ADMIN_EMAIL the admin steps (shipping, delivery, reviews, the staff invoice list, support tickets,
# return window, return) are skipped.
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
PDF_FILE=$(mktemp)
HEADER_FILE=$(mktemp)
trap 'rm -f "$BODY_FILE" "$PDF_FILE" "$HEADER_FILE"' EXIT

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

# download_pdf PATH TOKEN
# Sets STATUS, PDF_NAME to the file name in Content-Disposition, and PDF_START
# to the first 4 bytes of the body, which are %PDF for a real PDF.
download_pdf() {
  local path="$1" token="${2:-}"
  local args=(-sS -o "$PDF_FILE" -D "$HEADER_FILE" -w '%{http_code}')
  [[ -n "$token" ]] && args+=(-H "Authorization: Bearer $token")
  STATUS=$(curl "${args[@]}" "$BASE_URL$path") || failed "could not reach $BASE_URL$path"
  # An error answer has no Content-Disposition, so grep finding nothing is fine.
  PDF_NAME=$({ grep -i '^content-disposition:' "$HEADER_FILE" || true; } | sed -E 's/.*filename="?([^";]+)"?.*/\1/' | tr -d '\r')
  PDF_START=$(head -c 4 "$PDF_FILE")
  BODY=$(head -c 300 "$PDF_FILE" | tr -d '\0')
}

# wait_for_document ORDER_ID TOKEN KIND sets DOCUMENT_NUMBER.
# The invoices service makes the document a moment after it reads the order event.
wait_for_document() {
  local order_id="$1" token="$2" kind="$3"
  DOCUMENT_NUMBER=""
  for _ in $(seq "$WAIT_SECONDS"); do
    api GET "/api/invoices/me/orders/$order_id" "" "$token"
    expect_status 200 "listing the documents of order $order_id"
    DOCUMENT_NUMBER=$(field ".items[] | select(.kind == \"$kind\") | .number")
    [[ -n "$DOCUMENT_NUMBER" ]] && return
    sleep 1
  done
  failed "the invoices service never made a $kind for order $order_id"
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

# Waits for a new email to arrive after the one given, then prints its subject.
wait_for_subject() {
  local address="$1" previous_id="$2" id=""
  for _ in $(seq "$WAIT_SECONDS"); do
    id=$(latest_mail_id "$address")
    if [[ -n "$id" && "$id" != "$previous_id" ]]; then
      curl -sS "$MAILPIT_URL/api/v1/message/$id" | jq -r '.Subject'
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

# ---------- Invoice and credit note ----------
paid_order_id="$ORDER_ID"
wait_for_document "$paid_order_id" "$token" INVOICE
invoice_number="$DOCUMENT_NUMBER"
[[ "$invoice_number" =~ ^INV-[0-9]{4}-[0-9]{6,}$ ]] || failed "invoice number $invoice_number does not look like INV-2026-000042"
download_pdf "/api/invoices/documents/$invoice_number/pdf" "$token"
expect_status 200 "downloading invoice $invoice_number"
[[ "$PDF_START" == "%PDF" ]] || failed "invoice $invoice_number is not a PDF"
[[ "$PDF_NAME" == "$invoice_number.pdf" ]] || failed "invoice $invoice_number downloads as \"$PDF_NAME\""
invoice_file="$PDF_NAME"
download_pdf "/api/invoices/documents/$invoice_number/pdf" ""
expect_status 401 "downloading an invoice without logging in"
passed "order $paid_order_id has invoice $invoice_number, and its PDF downloads as $invoice_file"

api POST "/api/orders/$ORDER_ID/cancel" '{"reason": "Changed my mind"}' "$token"
expect_status 200 "cancelling"
wait_for_order "$ORDER_ID" "$token" '.status == "CANCELLED" and .refundStatus == "REFUNDED"' "CANCELLED and REFUNDED"
passed "cancelled order $ORDER_ID and the refund went through"

wait_for_document "$paid_order_id" "$token" CREDIT_NOTE
credit_note_number="$DOCUMENT_NUMBER"
cancels=$(field ".items[] | select(.kind == \"CREDIT_NOTE\") | .invoiceNumber")
[[ "$cancels" == "$invoice_number" ]] || failed "credit note $credit_note_number cancels \"$cancels\", expected $invoice_number"
passed "the refund made credit note $credit_note_number, which cancels $invoice_number"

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

# ---------- Admin: ship, deliver, review, then a return ----------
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

  # ---------- Reviews ----------
  # The reviews service learns about the delivery from order-events a moment later.
  can_review=""
  for _ in $(seq "$WAIT_SECONDS"); do
    api GET /api/reviews/me/reviewable "" "$token"
    expect_status 200 "listing the products the customer can review"
    can_review=$(field ".items[] | select(.productId == \"$PRODUCT_ID\") | .orderId")
    [[ -n "$can_review" ]] && break
    sleep 1
  done
  [[ -n "$can_review" ]] || failed "the reviews service never saw order $ORDER_ID delivered"

  api GET "/api/reviews/summary?ids=$PRODUCT_ID"
  expect_status 200 "reading the review summary"
  reviews_before=$(field '.items[0].count')
  review_body="{\"productId\": \"$PRODUCT_ID\", \"rating\": 4, \"title\": \"Smoke test review\", \"text\": \"Arrived on time and works as described.\"}"
  api POST /api/reviews/me/reviews "$review_body" "$token"
  expect_status 201 "writing a review"
  review_id=$(field '.id')
  [[ $(field '.verifiedPurchase') == "true" ]] || failed "review $review_id is not marked as a verified purchase"
  api POST /api/reviews/me/reviews "$review_body" "$token"
  expect_status 409 "writing a second review of the same product"
  passed "the customer reviewed $PRODUCT_ID after delivery, and a second review is refused"

  stranger_email="smoke-stranger-$(date +%s)@example.com"
  mail_before=$(latest_mail_id "$stranger_email")
  api POST /api/users/register \
    "{\"name\": \"Smoke Stranger\", \"email\": \"$stranger_email\", \"password\": \"$CUSTOMER_PASSWORD\", \"phone\": \"9000000000\"}"
  expect_status 201 "registering a second customer"
  stranger_token=$(field '.token')
  api POST /api/reviews/me/reviews "$review_body" "$stranger_token"
  expect_status 403 "reviewing with an email not verified yet"
  code=$(wait_for_code "$stranger_email" "$mail_before")
  api POST /api/users/verify-email "{\"otp\": \"$code\"}" "$stranger_token"
  expect_status 200 "verifying the second customer's email"
  stranger_token=$(field '.token')
  api POST /api/reviews/me/reviews "$review_body" "$stranger_token"
  expect_status 403 "reviewing a product never delivered to this customer"
  passed "a customer who never received $PRODUCT_ID cannot review it: $(field '.error')"

  api GET "/api/reviews/summary?ids=$PRODUCT_ID"
  [[ $(field '.items[0].count') == $((reviews_before + 1)) ]] || failed "the review count did not go up by 1: $BODY"
  api GET "/api/reviews/products/$PRODUCT_ID?pageSize=50"
  expect_status 200 "listing the product's reviews"
  [[ -n $(field ".items[] | select(.id == \"$review_id\") | .id") ]] || failed "review $review_id is not on the product page"
  passed "the product shows review $review_id, its review count went from $reviews_before to $((reviews_before + 1)), average $(field '.summary.average')"

  api POST "/api/reviews/admin/reviews/$review_id/hide" '{"reason": "Smoke test, hidden on purpose"}' "$token"
  expect_status 403 "a customer hiding a review"
  api POST "/api/reviews/admin/reviews/$review_id/hide" '{"reason": "Smoke test, hidden on purpose"}' "$admin_token"
  expect_status 200 "hiding the review"
  api GET "/api/reviews/products/$PRODUCT_ID?pageSize=50"
  [[ -z $(field ".items[] | select(.id == \"$review_id\") | .id") ]] || failed "hidden review $review_id is still on the product page"
  [[ $(field '.summary.count') == "$reviews_before" ]] || failed "the hidden review still counts in the summary"
  api POST "/api/reviews/admin/reviews/$review_id/unhide" "" "$admin_token"
  expect_status 200 "showing the review again"
  api GET "/api/reviews/products/$PRODUCT_ID?pageSize=50"
  [[ -n $(field ".items[] | select(.id == \"$review_id\") | .id") ]] || failed "review $review_id did not come back"
  passed "the admin hid review $review_id, it left the product page and the count, then came back"

  # Every run writes a review, so the run deletes it again. Otherwise each deploy adds one more fake review to the shop.
  api DELETE "/api/reviews/me/reviews/$review_id" "" "$token"
  expect_status 204 "the customer deleting review $review_id"
  api GET "/api/reviews/products/$PRODUCT_ID?pageSize=50"
  [[ -z $(field ".items[] | select(.id == \"$review_id\") | .id") ]] || failed "deleted review $review_id is still on the product page"
  [[ $(field '.summary.count') == "$reviews_before" ]] || failed "the review count is $(field '.summary.count') after the delete, expected $reviews_before"
  passed "the customer deleted review $review_id, so the review count is back to $reviews_before"

  # ---------- Invoices for staff ----------
  download_pdf "/api/invoices/documents/$invoice_number/pdf" "$stranger_token"
  expect_status 404 "another customer downloading invoice $invoice_number"
  passed "another customer gets 404 for invoice $invoice_number"

  api GET "/api/invoices/admin/documents?orderId=$paid_order_id" "" "$token"
  expect_status 403 "a customer listing every document"
  api GET "/api/invoices/admin/documents?orderId=$paid_order_id" "" "$admin_token"
  expect_status 200 "listing the documents of order $paid_order_id"
  [[ $(field '[.items[].number] | sort | join(" ")') == "$credit_note_number $invoice_number" ]] \
    || failed "the staff list for order $paid_order_id shows $(field '[.items[].number] | join(" ")')"
  download_pdf "/api/invoices/admin/documents/$credit_note_number/pdf" "$admin_token"
  expect_status 200 "the admin downloading credit note $credit_note_number"
  [[ "$PDF_START" == "%PDF" && "$PDF_NAME" == "$credit_note_number.pdf" ]] \
    || failed "credit note $credit_note_number downloads as \"$PDF_NAME\", starting \"$PDF_START\""
  passed "the admin listed $invoice_number and $credit_note_number for order $paid_order_id and downloaded $PDF_NAME"

  # ---------- Support tickets ----------
  ticket_body="{\"subject\": \"Smoke test question\", \"category\": \"delivery\", \"orderId\": \"$ORDER_ID\", \"message\": \"Where is my parcel? This comes from the smoke test.\"}"
  api POST /api/support/me/tickets "$ticket_body" "$token"
  expect_status 201 "opening a support ticket"
  ticket_id=$(field '.id')
  [[ $(field '.status') == "OPEN" && $(field '.orderId') == "$ORDER_ID" ]] \
    || failed "ticket $ticket_id should be OPEN and about order $ORDER_ID: $BODY"
  passed "the customer opened support ticket $ticket_id about order $ORDER_ID"

  api GET "/api/support/me/tickets/$ticket_id" "" "$stranger_token"
  expect_status 404 "another customer reading ticket $ticket_id"
  api POST /api/support/me/tickets "$ticket_body" "$stranger_token"
  expect_status 400 "another customer linking order $ORDER_ID to a ticket"
  passed "another customer gets 404 for ticket $ticket_id and cannot link order $ORDER_ID: $(field '.error')"

  api GET "/api/support/admin/tickets?status=OPEN&pageSize=50" "" "$token"
  expect_status 403 "a customer reading the support inbox"
  api GET "/api/support/admin/tickets?status=OPEN&pageSize=50" "" "$admin_token"
  expect_status 200 "reading the support inbox"
  [[ -n $(field ".items[] | select(.id == \"$ticket_id\") | .id") ]] || failed "ticket $ticket_id is not in the inbox of open tickets"
  mail_before=$(latest_mail_id "$CUSTOMER_EMAIL")
  api POST "/api/support/admin/tickets/$ticket_id/messages" '{"body": "It is with the courier and arrives tomorrow."}' "$admin_token"
  expect_status 201 "the admin replying to ticket $ticket_id"
  [[ $(field '.status') == "ANSWERED" ]] || failed "ticket $ticket_id is $(field '.status') after the staff reply, expected ANSWERED"
  passed "the admin found ticket $ticket_id in the inbox and replied, so it is ANSWERED"

  reply_subject=$(wait_for_subject "$CUSTOMER_EMAIL" "$mail_before")
  [[ "$reply_subject" == "New reply on your ticket #$ticket_id" ]] || failed "the reply email has the subject \"$reply_subject\""
  passed "the reply email reached Mailpit: \"$reply_subject\""

  api POST "/api/support/me/tickets/$ticket_id/messages" '{"body": "Thanks. Can the courier come after 5 PM?"}' "$token"
  expect_status 201 "the customer replying to ticket $ticket_id"
  [[ $(field '.status') == "OPEN" ]] || failed "ticket $ticket_id is $(field '.status') after the customer reply, expected OPEN"
  passed "the customer replied, so ticket $ticket_id is OPEN again with $(field '.messages | length') messages"

  api POST "/api/support/admin/tickets/$ticket_id/close" "" "$admin_token"
  expect_status 200 "the admin closing ticket $ticket_id"
  api GET "/api/support/me/tickets/$ticket_id" "" "$token"
  [[ $(field '.status') == "CLOSED" && $(field '.canReply') == "true" ]] \
    || failed "ticket $ticket_id should be CLOSED and still open to a reply: $(field '{status, canReply}')"
  passed "the admin closed ticket $ticket_id, and the customer can reply until $(field '.reopenUntil') to open it again"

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

  wait_for_document "$ORDER_ID" "$token" CREDIT_NOTE
  passed "the return made credit note $DOCUMENT_NUMBER for order $ORDER_ID"

  wait_for_stock "$stock_before" "after the return"
  passed "stock is back to $stock_before after the return"
fi

# ---------- Emails ----------
mail_count=$(curl -sS "$MAILPIT_URL/api/v1/search?query=to:$CUSTOMER_EMAIL" | jq '.messages_count')
# Sign-up code, card code, and one email per order step. The admin steps add
# shipped, out for delivery, delivered, extended, two return requests, a rejection,
# an approval and the refund, plus the support reply and the closed ticket.
expected_mails=6
[[ -n "$ADMIN_EMAIL" ]] && expected_mails=18
[[ "${demo_tools:-false}" == "true" ]] && expected_mails=20
(( mail_count >= expected_mails )) || failed "expected at least $expected_mails emails to $CUSTOMER_EMAIL, found $mail_count"
passed "$mail_count emails reached $CUSTOMER_EMAIL in Mailpit"

echo "All $step checks passed."
