"""The wording of every email, kept in one place.

Each function returns a (subject, body) pair of plain text.
"""

from datetime import datetime, timedelta, timezone

DEMO_LINE = "This is a demo shop. Payments are not real and no real money moved."

SIGN_OFF = "Thanks,\nOctobazaar"


def format_rupees(paise: int) -> str:
    """Formats paise as rupees with Indian digit grouping, so 12499900 becomes ₹1,24,999.00."""
    rupees, paise_part = divmod(abs(int(paise)), 100)
    digits = str(rupees)

    # The last three digits form one group, then every two digits after that.
    if len(digits) > 3:
        head, last_three = digits[:-3], digits[-3:]
        pairs = []
        while len(head) > 2:
            pairs.insert(0, head[-2:])
            head = head[:-2]
        if head:
            pairs.insert(0, head)
        digits = ",".join(pairs) + "," + last_three

    sign = "-" if paise < 0 else ""
    return f"{sign}₹{digits}.{paise_part:02d}"


# India has one time zone and no daylight saving, so a fixed offset is exact
# and needs no time zone database in the image.
INDIA_TIME = timezone(timedelta(hours=5, minutes=30), "IST")


def format_india_date(iso_time: str | None) -> str | None:
    """Turns an ISO time such as 2026-12-05T10:15:00Z into a date in India, such as 5 December 2026."""
    if not iso_time:
        return None
    moment = datetime.fromisoformat(iso_time).astimezone(INDIA_TIME)
    return f"{moment.day} {moment.strftime('%B')} {moment.year}"


def format_india_deadline(iso_time: str | None) -> str | None:
    """The date and time of day in India, such as 5 December 2026, 6:30 pm.

    The return window closes at the time of day the parcel was delivered,
    so the date alone does not say when it ends.
    """
    if not iso_time:
        return None
    moment = datetime.fromisoformat(iso_time).astimezone(INDIA_TIME)
    hour = moment.hour % 12 or 12
    half = "am" if moment.hour < 12 else "pm"
    return f"{format_india_date(iso_time)}, {hour}:{moment.minute:02d} {half}"


def _greeting(name: str) -> str:
    name = (name or "").strip()
    return f"Hi {name}," if name else "Hi there,"


def _compose(name: str, *paragraphs: str) -> str:
    parts = [_greeting(name), *paragraphs, SIGN_OFF, DEMO_LINE]
    return "\n\n".join(parts) + "\n"


# ---------- One-time codes ----------

_OTP_WORDING = {
    "VERIFY_EMAIL": (
        "Your Octobazaar sign-up code is {code}",
        "Use this code to confirm your email: {code}",
        "If you did not sign up at Octobazaar, ignore this email.",
    ),
    "RESET_PASSWORD": (
        "Your Octobazaar password reset code is {code}",
        "Use this code to set a new password: {code}",
        "If you did not ask to reset your password, ignore this email. Your password stays the same.",
    ),
    "ADMIN_LOGIN": (
        "Your Octobazaar admin login code is {code}",
        "Use this code to finish logging in to the admin panel: {code}",
        "If this was not you, someone knows your password. Change it now.",
    ),
    "CARD_PAYMENT": (
        "Your card payment code is {code}",
        "Your bank asks for this code to approve the card payment: {code}",
        "This is the fake bank OTP for the test card 4000 0027 6000 3184.",
    ),
}

OTP_PURPOSES = tuple(_OTP_WORDING)


def otp_email(name: str, code: str, purpose: str, expires_in_minutes: int) -> tuple[str, str]:
    subject, first_line, last_line = _OTP_WORDING[purpose]
    minutes = "1 minute" if expires_in_minutes == 1 else f"{expires_in_minutes} minutes"
    body = _compose(
        name,
        first_line.format(code=code),
        f"It works for {minutes}. Never share it with anyone.",
        last_line,
    )
    return subject.format(code=code), body


# ---------- Order updates from Kafka ----------

def _item_lines(items: list[dict]) -> str:
    return "\n".join(f"- {item['quantity']} x {item['name']}" for item in items)


def order_email(event: dict, shop_url: str) -> tuple[str, str] | None:
    """Returns the email for an order event, or None when the event needs no email."""
    builder = _ORDER_EMAILS.get(event.get("type"))
    if builder is None:
        return None

    data = event["data"]
    order_id = data["orderId"]
    link = f"See your order: {shop_url}/orders/{order_id}"
    return builder(data, order_id, link)


def _paid(data: dict, order_id, link: str) -> tuple[str, str]:
    return f"Order #{order_id} confirmed", _compose(
        data.get("customerName"),
        f"Thanks for your order. We got your payment of {format_rupees(data['totalPaise'])}.",
        _item_lines(data.get("items", [])),
        "We will email you again when it ships.",
        link,
    )


def _cancelled(data: dict, order_id, link: str) -> tuple[str, str]:
    reason = data.get("reason") or "No reason given."
    if data.get("status") == "PAYMENT_FAILED":
        # The bank's reason is a short label such as "Wrong CVV", so it goes in quotes
        # inside a full sentence, the way the order page shows it.
        bank_reason = data.get("reason")
        reason_sentence = f' The reason was "{bank_reason}".' if bank_reason else ""
        return f"Payment failed for order #{order_id}", _compose(
            data.get("customerName"),
            f"Your payment for order #{order_id} did not go through.{reason_sentence}",
            "Nothing was charged. The items are back in your cart, so you can check out again with another card.",
            link,
        )
    return f"Order #{order_id} cancelled", _compose(
        data.get("customerName"),
        f"Order #{order_id} is cancelled. Reason: {reason}",
        f"Your refund of {format_rupees(data['totalPaise'])} is on its way. We will email you when it is done.",
        link,
    )


def _shipped(data: dict, order_id, link: str) -> tuple[str, str]:
    courier = data.get("courier") or "our courier"
    tracking = data.get("trackingNumber")
    tracking_line = f"Tracking number: {tracking}" if tracking else "We will share the tracking number soon."
    return f"Order #{order_id} has shipped", _compose(
        data.get("customerName"),
        f"Good news. Order #{order_id} left our warehouse with {courier}.",
        tracking_line,
        _item_lines(data.get("items", [])),
        link,
    )


def _out_for_delivery(data: dict, order_id, link: str) -> tuple[str, str]:
    courier = data.get("courier") or "The courier"
    return f"Order #{order_id} is out for delivery", _compose(
        data.get("customerName"),
        f"{courier} is bringing order #{order_id} to you today.",
        "Keep your phone close in case the delivery person calls.",
        link,
    )


def _return_deadline_line(data: dict) -> str:
    last_day = format_india_deadline(data.get("returnWindowEndsAt"))
    if last_day is None:
        return "If something is wrong, you can ask for a return from your orders page."
    return f"If something is wrong, you can ask for a return from your orders page until {last_day}."


def _delivered(data: dict, order_id, link: str) -> tuple[str, str]:
    return f"Order #{order_id} was delivered", _compose(
        data.get("customerName"),
        f"Order #{order_id} was delivered. We hope you like it.",
        _return_deadline_line(data),
        link,
    )


def _return_window_extended(data: dict, order_id, link: str) -> tuple[str, str]:
    last_day = format_india_deadline(data.get("returnWindowEndsAt"))
    until = f"until {last_day}" if last_day else "for a few more days"
    return f"More time to return order #{order_id}", _compose(
        data.get("customerName"),
        f"We gave you more time to return order #{order_id}. You can now ask for a return {until}.",
        link,
    )


def _return_window_changed(data: dict, order_id, link: str) -> tuple[str, str]:
    """Staff set the last day to return by hand. It can open the window or close it."""
    last_day = format_india_deadline(data.get("returnWindowEndsAt"))
    if last_day is None:
        return f"Return window updated for order #{order_id}", _compose(
            data.get("customerName"),
            f"We changed the return window for order #{order_id}. Your orders page shows the new last day.",
            link,
        )
    if _return_window_still_open(data):
        return f"Return window updated for order #{order_id}", _compose(
            data.get("customerName"),
            f"You can return order #{order_id} until {last_day}.",
            link,
        )
    return f"Return window closed for order #{order_id}", _compose(
        data.get("customerName"),
        f"The return window for order #{order_id} closed on {last_day}.",
        link,
    )


def _return_requested(data: dict, order_id, link: str) -> tuple[str, str]:
    return f"We got your return request for order #{order_id}", _compose(
        data.get("customerName"),
        f"You asked to return order #{order_id}. Reason: {data.get('reason') or 'No reason given.'}",
        "Our team will check it and email you with the answer.",
        link,
    )


def _return_approved(data: dict, order_id, link: str) -> tuple[str, str]:
    return f"Return approved for order #{order_id}", _compose(
        data.get("customerName"),
        f"We approved the return of order #{order_id}.",
        f"Your refund of {format_rupees(data['totalPaise'])} is on its way. We will email you when it is done.",
        link,
    )


def _return_window_still_open(data: dict) -> bool:
    ends_at = data.get("returnWindowEndsAt")
    if not ends_at:
        return False
    return datetime.fromisoformat(ends_at) > datetime.now(timezone.utc)


def _return_rejected(data: dict, order_id, link: str) -> tuple[str, str]:
    paragraphs = [
        f"We could not approve the return of order #{order_id}. Reason: {data.get('reason') or 'No reason given.'}",
    ]
    # A rejection does not close the window. While it is open, the customer can ask again.
    if _return_window_still_open(data):
        last_day = format_india_deadline(data["returnWindowEndsAt"])
        paragraphs.append(f"You can ask for a return again until {last_day}.")
    paragraphs.append(
        "This address does not take replies. If you think we got it wrong, "
        "press Get help with this order on the order page to open a help ticket."
    )
    return f"Return not approved for order #{order_id}", _compose(
        data.get("customerName"),
        *paragraphs,
        link,
    )


def _refunded(data: dict, order_id, link: str) -> tuple[str, str]:
    return f"Refund done for order #{order_id}", _compose(
        data.get("customerName"),
        f"We refunded {format_rupees(data['totalPaise'])} for order #{order_id} to the card you paid with.",
        link,
    )


_ORDER_EMAILS = {
    "ORDER_PAID": _paid,
    "ORDER_CANCELLED": _cancelled,
    "ORDER_SHIPPED": _shipped,
    "ORDER_OUT_FOR_DELIVERY": _out_for_delivery,
    "ORDER_DELIVERED": _delivered,
    "RETURN_WINDOW_EXTENDED": _return_window_extended,
    "RETURN_WINDOW_CHANGED": _return_window_changed,
    "RETURN_REQUESTED": _return_requested,
    "RETURN_APPROVED": _return_approved,
    "RETURN_REJECTED": _return_rejected,
    "ORDER_REFUNDED": _refunded,
}

ORDER_EVENT_TYPES = tuple(_ORDER_EMAILS)


# ---------- Support tickets ----------

def _quoted(text: str) -> str:
    """Marks each line of a staff reply with "> ", the usual way to quote in a plain text email."""
    return "\n".join(f"> {line}" if line else ">" for line in text.strip().splitlines())


def support_email(
    name: str,
    ticket_number: str,
    subject: str,
    kind: str,
    shop_url: str,
    message: str | None = None,
    closed_by: str | None = None,
    reopen_days: int = 14,
) -> tuple[str, str]:
    """The email for a help ticket. kind is STAFF_REPLY or CLOSED."""
    link = f"See your ticket: {shop_url}/help/tickets/{ticket_number}"
    if kind == "STAFF_REPLY":
        return f"New reply on your ticket #{ticket_number}", _compose(
            name,
            f'Our support team replied to your ticket #{ticket_number}, "{subject}".',
            _quoted(message or ""),
            "To answer, reply on the ticket page. Replies to this email do not reach us.",
            link,
        )
    who = "You closed" if closed_by == "customer" else "We closed"
    days = "1 day" if reopen_days == 1 else f"{reopen_days} days"
    return f"Ticket #{ticket_number} is closed", _compose(
        name,
        f'{who} your ticket #{ticket_number}, "{subject}".',
        f"Not solved yet? Reply on the ticket page within {days} and it opens again. After that, open a new ticket.",
        link,
    )


SUPPORT_KINDS = ("STAFF_REPLY", "CLOSED")
