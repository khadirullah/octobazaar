from tests.conftest import INTERNAL_TOKEN

HEADERS = {"X-Internal-Token": INTERNAL_TOKEN}


def reply_body(**overrides):
    body = {
        "to": "demo.customer@example.com",
        "name": "Demo Customer",
        "ticketNumber": "42",
        "subject": "Where is my parcel?",
        "kind": "STAFF_REPLY",
        "message": "It arrives tomorrow.\nThe courier is Octo Express.",
    }
    body.update(overrides)
    return body


def close_body(**overrides):
    body = {
        "to": "demo.customer@example.com",
        "name": "Demo Customer",
        "ticketNumber": "42",
        "subject": "Where is my parcel?",
        "kind": "CLOSED",
        "closedBy": "staff",
        "reopenDays": 14,
    }
    body.update(overrides)
    return body


def test_sends_the_staff_reply_email(client, mailer):
    response = client.post("/internal/emails/support", json=reply_body(), headers=HEADERS)

    assert response.status_code == 202
    assert response.json() == {"status": "sent"}
    assert len(mailer.sent) == 1
    email = mailer.sent[0]
    assert email["to"] == "demo.customer@example.com"
    assert email["subject"] == "New reply on your ticket #42"
    assert "> It arrives tomorrow.\n> The courier is Octo Express." in email["body"]
    assert "https://shop.example.com/help/tickets/42" in email["body"]


def test_sends_the_closed_email(client, mailer):
    response = client.post("/internal/emails/support", json=close_body(), headers=HEADERS)

    assert response.status_code == 202
    assert mailer.sent[0]["subject"] == "Ticket #42 is closed"
    assert "within 14 days" in mailer.sent[0]["body"]


def test_rejects_a_missing_or_wrong_internal_token(client, mailer):
    assert client.post("/internal/emails/support", json=reply_body()).status_code == 401
    response = client.post("/internal/emails/support", json=reply_body(), headers={"X-Internal-Token": "guess"})

    assert response.status_code == 401
    assert response.json() == {"error": "Internal calls only"}
    assert mailer.sent == []


def test_a_staff_reply_needs_its_text(client, mailer):
    response = client.post("/internal/emails/support", json=reply_body(message="   "), headers=HEADERS)

    assert response.status_code == 400
    assert "message is required" in response.json()["error"]
    assert mailer.sent == []


def test_rejects_an_unknown_kind_or_a_bad_ticket_number(client, mailer):
    unknown_kind = client.post("/internal/emails/support", json=reply_body(kind="REOPENED"), headers=HEADERS)
    bad_number = client.post("/internal/emails/support", json=reply_body(ticketNumber="42; DROP"), headers=HEADERS)
    bad_who = client.post("/internal/emails/support", json=close_body(closedBy="robot"), headers=HEADERS)

    assert unknown_kind.status_code == 400
    assert "kind" in unknown_kind.json()["error"]
    assert bad_number.status_code == 400
    assert "ticketNumber" in bad_number.json()["error"]
    assert bad_who.status_code == 400
    assert mailer.sent == []


def test_answers_502_and_counts_the_failure_when_the_mail_server_refuses(client, mailer):
    mailer.fail = True

    response = client.post("/internal/emails/support", json=reply_body(), headers=HEADERS)

    assert response.status_code == 502
    assert response.json() == {"error": "The mail server did not accept the email"}
    metrics = client.get("/metrics").text
    assert 'notifications_emails_failed_total{kind="SUPPORT_STAFF_REPLY"}' in metrics


def test_counts_sent_support_emails_by_kind(client):
    client.post("/internal/emails/support", json=close_body(), headers=HEADERS)

    metrics = client.get("/metrics").text
    assert 'notifications_emails_sent_total{kind="SUPPORT_CLOSED"}' in metrics
    assert 'route="/internal/emails/support"' in metrics


def test_never_logs_the_reply_text(client, caplog):
    with caplog.at_level("INFO", logger="notifications"):
        client.post("/internal/emails/support", json=reply_body(message="My card number is in here"), headers=HEADERS)

    assert "support email sent" in caplog.text
    assert "My card number" not in caplog.text
