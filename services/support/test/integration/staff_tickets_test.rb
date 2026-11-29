require "test_helper"

class StaffTicketsTest < ActionDispatch::IntegrationTest
  ADMIN = "/api/support/admin".freeze

  def admin
    login(id: "1", role: "admin", name: "Demo Staff")
  end

  test "staff routes need an admin login" do
    get "#{ADMIN}/tickets"
    assert_response :unauthorized
    assert_equal({ "error" => "Log in first" }, json)

    get "#{ADMIN}/tickets", headers: login(secret: "another-secret-that-is-32-characters-long")
    assert_response :unauthorized
    assert_equal({ "error" => "Your login has expired or is not valid, log in again" }, json)

    get "#{ADMIN}/tickets", headers: login
    assert_response :forbidden
    assert_equal "Admins only", json["error"]
  end

  test "the inbox filters by status and category and counts each status" do
    open_delivery = make_ticket(category: "delivery", now: 3.hours.ago)
    answered = make_ticket(category: "payment", now: 2.hours.ago)
    answered.staff_reply!(staff_user, "Your refund is on its way.", now: 2.hours.ago)
    closed = make_ticket(category: "delivery", user: customer_user(id: "8"), now: 1.hour.ago)
    closed.close!("staff")

    get "#{ADMIN}/tickets", headers: admin
    assert_response :ok
    assert_equal [closed, answered, open_delivery].map { |ticket| ticket.id.to_s }, json["items"].map { |item| item["id"] }
    assert_equal "user8@example.com", json["items"].first["customerEmail"]
    assert_equal 2, json["items"].second["messageCount"]

    get "#{ADMIN}/tickets", params: { status: "OPEN" }, headers: admin
    assert_equal [open_delivery.id.to_s], json["items"].map { |item| item["id"] }

    get "#{ADMIN}/tickets", params: { category: "delivery" }, headers: admin
    assert_equal [closed.id.to_s, open_delivery.id.to_s], json["items"].map { |item| item["id"] }

    get "#{ADMIN}/tickets", params: { category: "refund" }, headers: admin
    assert_response :bad_request
    assert_equal "category must be one of order, payment, delivery, return, account, other", json["error"]

    get "#{ADMIN}/stats", headers: admin
    assert_equal({ "open" => 1, "answered" => 1, "closed" => 1, "total" => 3 }, json)
  end

  test "a staff reply is saved, waits for the customer and emails them" do
    ticket = make_ticket(order_id: "42")
    email = stub_email
    sent_before = metric_value(Support::Metrics::EMAILS_SENT, kind: "STAFF_REPLY")

    post_json "#{ADMIN}/tickets/#{ticket.id}/messages", { body: "It arrives tomorrow." }, admin

    assert_response :created
    assert_equal "ANSWERED", json["status"]
    assert_equal "42", json["orderId"]
    assert_equal "Demo Staff", json["messages"].last["authorName"]
    assert_requested(email.with do |request|
      body = JSON.parse(request.body)
      body["kind"] == "STAFF_REPLY" && body["message"] == "It arrives tomorrow." &&
        body["ticketNumber"] == ticket.id.to_s && body["to"] == "user7@example.com" &&
        request.headers["X-Internal-Token"] == "test-internal-token"
    end)
    assert_equal sent_before + 1, metric_value(Support::Metrics::EMAILS_SENT, kind: "STAFF_REPLY")
  end

  test "a failed email never loses the reply" do
    ticket = make_ticket
    stub_email(status: 502)
    failed_before = metric_value(Support::Metrics::EMAILS_FAILED, kind: "STAFF_REPLY")

    post_json "#{ADMIN}/tickets/#{ticket.id}/messages", { body: "It arrives tomorrow." }, admin

    assert_response :created
    assert_equal "ANSWERED", ticket.reload.status
    assert_equal "It arrives tomorrow.", ticket.messages.last.body
    assert_equal failed_before + 1, metric_value(Support::Metrics::EMAILS_FAILED, kind: "STAFF_REPLY")
  end

  test "staff close and reopen a ticket, and must reopen before replying" do
    ticket = make_ticket
    email = stub_email

    post_json "#{ADMIN}/tickets/#{ticket.id}/close", {}, admin
    assert_response :ok
    assert_equal "CLOSED", json["status"]
    assert_equal "staff", json["closedBy"]
    assert_requested(email.with { |request| JSON.parse(request.body).values_at("kind", "closedBy", "reopenDays") == ["CLOSED", "staff", 14] })

    post_json "#{ADMIN}/tickets/#{ticket.id}/messages", { body: "One more thing." }, admin
    assert_response :conflict
    assert_equal "Reopen the ticket before you reply", json["error"]

    post_json "#{ADMIN}/tickets/#{ticket.id}/reopen", {}, admin
    assert_response :ok
    assert_equal "OPEN", json["status"]

    post_json "#{ADMIN}/tickets/#{ticket.id}/reopen", {}, admin
    assert_response :conflict
    assert_equal "This ticket is not closed", json["error"]
  end

  test "a missing ticket answers 404" do
    get "#{ADMIN}/tickets/999999", headers: admin
    assert_response :not_found
    assert_equal "Ticket not found", json["error"]
  end
end
