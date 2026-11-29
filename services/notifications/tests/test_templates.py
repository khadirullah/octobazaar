import pytest

from app import templates


@pytest.mark.parametrize(
    ("paise", "expected"),
    [
        (0, "₹0.00"),
        (4900, "₹49.00"),
        (99950, "₹999.50"),
        (2499900, "₹24,999.00"),
        (12499900, "₹1,24,999.00"),
        (1234567890, "₹1,23,45,678.90"),
    ],
)
def test_formats_rupees_with_indian_grouping(paise, expected):
    assert templates.format_rupees(paise) == expected


@pytest.mark.parametrize("purpose", templates.OTP_PURPOSES)
def test_every_otp_email_has_the_code_and_the_demo_line(purpose):
    subject, body = templates.otp_email("Demo", "482913", purpose, 5)

    assert "482913" in subject
    assert "482913" in body
    assert "5 minutes" in body
    assert body.rstrip().endswith(templates.DEMO_LINE)


def test_otp_email_greets_by_name_or_falls_back():
    _, with_name = templates.otp_email("Demo", "111111", "VERIFY_EMAIL", 5)
    _, without_name = templates.otp_email("", "111111", "VERIFY_EMAIL", 1)

    assert with_name.startswith("Hi Demo,")
    assert without_name.startswith("Hi there,")
    assert "1 minute." in without_name


def order_event(event_type, **data):
    base = {
        "orderId": 42,
        "userId": "7",
        "customerEmail": "demo.customer@example.com",
        "customerName": "Demo Customer",
        "status": "PAID",
        "totalPaise": 2499900,
        "reason": None,
        "items": [{"productId": "MOB-1001", "name": "Zentro Nova 5G", "quantity": 1, "unitPricePaise": 2499900}],
    }
    base.update(data)
    return {"eventId": "e-1", "type": event_type, "orderId": 42, "data": base}


@pytest.mark.parametrize("event_type", templates.ORDER_EVENT_TYPES)
def test_every_order_email_names_the_order_and_ends_with_the_demo_line(event_type):
    subject, body = templates.order_email(order_event(event_type, reason="Changed my mind"), "https://shop.example.com")

    assert "#42" in subject
    assert "https://shop.example.com/orders/42" in body
    assert body.rstrip().endswith(templates.DEMO_LINE)


def test_paid_email_lists_items_and_total():
    subject, body = templates.order_email(order_event("ORDER_PAID"), "https://shop.example.com")

    assert subject == "Order #42 confirmed"
    assert "₹24,999.00" in body
    assert "- 1 x Zentro Nova 5G" in body


def test_failed_payment_reads_differently_from_a_cancel():
    failed_subject, failed_body = templates.order_email(
        order_event("ORDER_CANCELLED", status="PAYMENT_FAILED", reason="Card declined"),
        "https://shop.example.com",
    )
    cancel_subject, cancel_body = templates.order_email(
        order_event("ORDER_CANCELLED", status="CANCELLED", reason="Ordered by mistake"),
        "https://shop.example.com",
    )

    assert failed_subject == "Payment failed for order #42"
    assert 'did not go through. The reason was "Card declined".\n' in failed_body
    assert "Nothing was charged" in failed_body
    assert "back in your cart" in failed_body
    assert cancel_subject == "Order #42 cancelled"
    assert "refund of ₹24,999.00" in cancel_body


def test_failed_payment_without_a_reason_still_ends_its_sentence():
    _, body = templates.order_email(
        order_event("ORDER_CANCELLED", status="PAYMENT_FAILED"),
        "https://shop.example.com",
    )

    assert "Your payment for order #42 did not go through.\n" in body
    assert "reason" not in body


@pytest.mark.parametrize("event_type", ["ORDER_CREATED", "REFUND_REQUESTED", "SOMETHING_NEW"])
def test_events_without_an_email_return_none(event_type):
    assert templates.order_email(order_event(event_type), "https://shop.example.com") is None


def test_shipped_email_names_the_courier_and_tracking_number():
    subject, body = templates.order_email(
        order_event("ORDER_SHIPPED", status="SHIPPED", courier="Octo Express", trackingNumber="OBX4821930576"),
        "https://shop.example.com",
    )

    assert subject == "Order #42 has shipped"
    assert "Octo Express" in body
    assert "Tracking number: OBX4821930576" in body


def test_out_for_delivery_email_says_it_arrives_today():
    subject, body = templates.order_email(
        order_event("ORDER_OUT_FOR_DELIVERY", status="OUT_FOR_DELIVERY", courier="Octo Express"),
        "https://shop.example.com",
    )

    assert subject == "Order #42 is out for delivery"
    assert "Octo Express is bringing order #42 to you today." in body


def test_delivered_email_names_the_last_day_to_return_in_india_time():
    # 18:45 UTC on 4 December is already 12:15 am on 5 December in India.
    _, body = templates.order_email(
        order_event("ORDER_DELIVERED", status="DELIVERED", returnWindowEndsAt="2026-12-04T18:45:00Z"),
        "https://shop.example.com",
    )

    assert "until 5 December 2026, 12:15 am." in body


def test_delivered_email_still_reads_well_without_a_last_day():
    _, body = templates.order_email(order_event("ORDER_DELIVERED", status="DELIVERED"), "https://shop.example.com")

    assert "ask for a return from your orders page." in body


def test_return_window_extended_email_names_the_new_last_day():
    subject, body = templates.order_email(
        order_event("RETURN_WINDOW_EXTENDED", status="DELIVERED", returnWindowEndsAt="2026-12-10T06:30:00Z"),
        "https://shop.example.com",
    )

    assert subject == "More time to return order #42"
    assert "until 10 December 2026, 12:00 pm." in body


def test_window_changed_email_names_the_new_last_day_when_it_is_ahead():
    subject, body = templates.order_email(
        order_event("RETURN_WINDOW_CHANGED", status="DELIVERED", returnWindowEndsAt="2099-12-05T06:30:00Z"),
        "https://shop.example.com",
    )

    assert subject == "Return window updated for order #42"
    assert "You can return order #42 until 5 December 2099, 12:00 pm." in body


def test_window_changed_email_says_the_window_closed_when_the_last_day_passed():
    subject, body = templates.order_email(
        order_event("RETURN_WINDOW_CHANGED", status="DELIVERED", returnWindowEndsAt="2000-01-05T06:30:00Z"),
        "https://shop.example.com",
    )

    assert subject == "Return window closed for order #42"
    assert "The return window for order #42 closed on 5 January 2000, 12:00 pm." in body
    assert "You can return" not in body


def test_window_changed_email_reads_well_without_a_last_day():
    subject, body = templates.order_email(
        order_event("RETURN_WINDOW_CHANGED", status="DELIVERED"),
        "https://shop.example.com",
    )

    assert subject == "Return window updated for order #42"
    assert "Your orders page shows the new last day." in body


def test_rejected_email_says_the_customer_can_ask_again_while_the_window_is_open():
    subject, body = templates.order_email(
        order_event("RETURN_REJECTED", status="DELIVERED", reason="Tag removed",
                    returnWindowEndsAt="2099-12-05T06:30:00.123Z"),
        "https://shop.example.com",
    )

    assert subject == "Return not approved for order #42"
    assert "Reason: Tag removed" in body
    assert "You can ask for a return again until 5 December 2099, 12:00 pm." in body


def test_rejected_email_does_not_invite_a_new_request_after_the_window_closed():
    _, body = templates.order_email(
        order_event("RETURN_REJECTED", status="DELIVERED", reason="Tag removed",
                    returnWindowEndsAt="2000-01-05T06:30:00Z"),
        "https://shop.example.com",
    )

    assert "Reason: Tag removed" in body
    assert "again until" not in body


def test_rejected_email_reads_well_without_a_last_day():
    _, body = templates.order_email(
        order_event("RETURN_REJECTED", status="DELIVERED", reason="Tag removed"),
        "https://shop.example.com",
    )

    assert "again until" not in body
    assert "Get help with this order" in body
    assert "Reply to this email" not in body


@pytest.mark.parametrize(
    ("iso_time", "expected"),
    [
        ("2026-12-05T10:15:00Z", "5 December 2026"),
        ("2026-12-31T18:30:00Z", "1 January 2027"),
        ("2026-12-31T18:29:59+00:00", "31 December 2026"),
        (None, None),
    ],
)
def test_formats_dates_in_india_time(iso_time, expected):
    assert templates.format_india_date(iso_time) == expected


@pytest.mark.parametrize(
    ("iso_time", "expected"),
    [
        ("2026-12-05T13:00:00Z", "5 December 2026, 6:30 pm"),
        ("2026-12-04T18:45:00Z", "5 December 2026, 12:15 am"),
        ("2026-12-05T06:30:00Z", "5 December 2026, 12:00 pm"),
    ],
)
def test_deadline_has_the_time_of_day_in_india(iso_time, expected):
    assert templates.format_india_deadline(iso_time) == expected


@pytest.mark.parametrize("kind", templates.SUPPORT_KINDS)
def test_every_support_email_names_the_ticket_links_it_and_ends_with_the_demo_line(kind):
    subject, body = templates.support_email(
        "Demo", "42", "Where is my parcel?", kind, "https://shop.example.com", message="It arrives tomorrow.", closed_by="staff"
    )

    assert "#42" in subject
    assert body.startswith("Hi Demo,")
    assert '"Where is my parcel?"' in body
    assert "https://shop.example.com/help/tickets/42" in body
    assert body.rstrip().endswith(templates.DEMO_LINE)


def test_staff_reply_email_quotes_every_line_of_the_reply():
    _, body = templates.support_email(
        "Demo", "42", "Refund", "STAFF_REPLY", "https://shop.example.com", message="Line one\n\nLine three"
    )

    assert "> Line one\n>\n> Line three" in body
    assert "Replies to this email do not reach us." in body


def test_closed_email_says_who_closed_it_and_how_long_it_can_reopen():
    _, by_staff = templates.support_email("Demo", "42", "Refund", "CLOSED", "https://shop.example.com", closed_by="staff", reopen_days=14)
    _, by_customer = templates.support_email("", "42", "Refund", "CLOSED", "https://shop.example.com", closed_by="customer", reopen_days=1)

    assert "We closed your ticket #42" in by_staff
    assert "within 14 days" in by_staff
    assert by_customer.startswith("Hi there,")
    assert "You closed your ticket #42" in by_customer
    assert "within 1 day and" in by_customer
