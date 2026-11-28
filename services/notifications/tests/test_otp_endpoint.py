from tests.conftest import INTERNAL_TOKEN


def otp_body(**overrides):
    body = {"to": "demo.customer@example.com", "name": "Demo", "code": "482913", "purpose": "VERIFY_EMAIL", "expiresInMinutes": 5}
    body.update(overrides)
    return body


def test_sends_the_otp_email(client, mailer):
    response = client.post("/internal/emails/otp", json=otp_body(), headers={"X-Internal-Token": INTERNAL_TOKEN})

    assert response.status_code == 202
    assert response.json() == {"status": "sent"}
    assert len(mailer.sent) == 1
    assert mailer.sent[0]["to"] == "demo.customer@example.com"
    assert "482913" in mailer.sent[0]["body"]


def test_rejects_a_missing_internal_token(client, mailer):
    response = client.post("/internal/emails/otp", json=otp_body())

    assert response.status_code == 401
    assert response.json() == {"error": "Internal calls only"}
    assert mailer.sent == []


def test_rejects_a_wrong_internal_token(client, mailer):
    response = client.post("/internal/emails/otp", json=otp_body(), headers={"X-Internal-Token": "guess"})

    assert response.status_code == 401
    assert mailer.sent == []


def test_rejects_an_unknown_purpose_with_the_shared_error_shape(client, mailer):
    response = client.post(
        "/internal/emails/otp",
        json=otp_body(purpose="SOMETHING_ELSE"),
        headers={"X-Internal-Token": INTERNAL_TOKEN},
    )

    assert response.status_code == 400
    assert "purpose" in response.json()["error"]
    assert mailer.sent == []


def test_rejects_a_code_that_is_not_six_digits(client):
    response = client.post(
        "/internal/emails/otp",
        json=otp_body(code="12345"),
        headers={"X-Internal-Token": INTERNAL_TOKEN},
    )

    assert response.status_code == 400


def test_answers_502_when_the_mail_server_refuses(client, mailer):
    mailer.fail = True

    response = client.post("/internal/emails/otp", json=otp_body(), headers={"X-Internal-Token": INTERNAL_TOKEN})

    assert response.status_code == 502
    assert response.json() == {"error": "The mail server did not accept the email"}


def test_health_and_metrics(client):
    assert client.get("/health/live").json() == {"status": "ok"}
    assert client.get("/health/ready").status_code == 200

    client.post("/internal/emails/otp", json=otp_body(), headers={"X-Internal-Token": INTERNAL_TOKEN})
    metrics = client.get("/metrics").text
    assert 'notifications_emails_sent_total{kind="VERIFY_EMAIL"}' in metrics
    assert "http_request_duration_seconds" in metrics


def test_unknown_path_uses_the_shared_error_shape(client):
    response = client.get("/nope")

    assert response.status_code == 404
    assert response.json() == {"error": "Not Found"}
