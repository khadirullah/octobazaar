require "test_helper"

class CustomerTicketsTest < ActionDispatch::IntegrationTest
  TICKETS = "/api/support/me/tickets".freeze

  def open_body(**fields)
    { subject: "Where is my parcel?", category: "delivery", message: "It has been five days since it shipped.", **fields }
  end

  def stub_order(id, status: 200, body: { id: id.to_s })
    stub_request(:get, "http://orders.test/api/orders/#{id}").to_return(status: status, body: body.to_json)
  end

  test "every route needs a login" do
    get TICKETS
    assert_response :unauthorized
    assert_equal({ "error" => "Log in first" }, json)

    post_json TICKETS, open_body, login(expires_at: 1.second.ago)
    assert_response :unauthorized
    assert_equal({ "error" => "Your login has expired or is not valid, log in again" }, json)
  end

  test "a refused token asks the customer to log in again" do
    unsigned = JWT.encode({ sub: "7", iss: "octobazaar-users", exp: 1.hour.from_now.to_i }, nil, "none")
    refused = [
      token_for(expires_at: 1.minute.ago),
      token_for(secret: "another-secret-that-is-32-characters-long"),
      unsigned,
      "not-a-token",
    ]

    refused.each do |token|
      get TICKETS, headers: { "Authorization" => "Bearer #{token}" }

      assert_response :unauthorized
      assert_equal({ "error" => "Your login has expired or is not valid, log in again" }, json)
    end
  end

  test "Bearer with only spaces after it counts as no token" do
    ["Bearer ", "Bearer    "].each do |header|
      get TICKETS, headers: { "Authorization" => header }

      assert_response :unauthorized
      assert_equal({ "error" => "Log in first" }, json)
    end
  end

  test "a token with a space inside counts as sent and refused" do
    get TICKETS, headers: { "Authorization" => "Bearer a b" }

    assert_response :unauthorized
    assert_equal({ "error" => "Your login has expired or is not valid, log in again" }, json)
  end

  test "opening a ticket needs a verified email" do
    post_json TICKETS, open_body, login(verified: false)

    assert_response :forbidden
    assert_equal "Verify your email before opening a ticket", json["error"]
    assert_equal 0, Ticket.count
  end

  test "a customer opens a ticket and sees it with its thread" do
    opened_before = metric_value(Support::Metrics::TICKETS_OPENED, category: "delivery")

    post_json TICKETS, open_body, login

    assert_response :created
    assert_equal "OPEN", json["status"]
    assert_equal "delivery", json["category"]
    assert_nil json["orderId"]
    assert_equal true, json["canReply"]
    assert_equal ["It has been five days since it shipped."], json["messages"].map { |message| message["body"] }
    assert_equal "customer", json["messages"].first["from"]
    assert_equal opened_before + 1, metric_value(Support::Metrics::TICKETS_OPENED, category: "delivery")

    get "#{TICKETS}/#{json['id']}", headers: login
    assert_response :ok
    assert_equal "Where is my parcel?", json["subject"]
  end

  test "a linked order is checked with orders, using the customer's own token" do
    token = token_for
    check = stub_request(:get, "http://orders.test/api/orders/42")
      .with(headers: { "Authorization" => "Bearer #{token}" })
      .to_return(status: 200, body: { id: "42" }.to_json)

    post_json TICKETS, open_body(orderId: "42", category: "order"), "Authorization" => "Bearer #{token}"

    assert_response :created
    assert_equal "42", json["orderId"]
    assert_requested check
  end

  test "someone else's order cannot be linked" do
    stub_order(43, status: 404, body: { error: "Order not found" })
    checks_before = metric_value(Support::Metrics::ORDER_CHECKS, result: "not_owned")

    post_json TICKETS, open_body(orderId: 43), login

    assert_response :bad_request
    assert_equal "Order 43 is not one of your orders", json["error"]
    assert_equal 0, Ticket.count
    assert_equal checks_before + 1, metric_value(Support::Metrics::ORDER_CHECKS, result: "not_owned")
  end

  test "when orders cannot answer, no ticket is opened and the customer can try again" do
    stub_request(:get, "http://orders.test/api/orders/42").to_raise(Errno::ECONNREFUSED)

    post_json TICKETS, open_body(orderId: "42"), login

    assert_response :service_unavailable
    assert_equal "We could not check the order right now. Try again in a minute", json["error"]
    assert_equal 0, Ticket.count
  end

  test "a bad field gets 400 with a plain message, before orders is asked" do
    post_json TICKETS, open_body(subject: "Hi", orderId: "42"), login
    assert_response :bad_request
    assert_equal "subject must be 3 to 120 characters on one line", json["error"]

    post_json TICKETS, open_body(category: "refund"), login
    assert_equal "category must be one of order, payment, delivery, return, account, other", json["error"]

    post_json TICKETS, open_body(message: "x"), login
    assert_equal "message must be 2 to 4000 characters", json["error"]

    post_json TICKETS, open_body(orderId: "abc"), login
    assert_equal "orderId must be an order number such as 42", json["error"]

    post_json TICKETS, open_body(subject: ["not", "text"]), login
    assert_equal "subject must be 3 to 120 characters on one line", json["error"]

    assert_not_requested :get, %r{orders.test}
  end

  test "a body that is not JSON gets 400, and a huge body gets 413" do
    post TICKETS, params: "{not json", headers: login.merge("Content-Type" => "application/json")
    assert_response :bad_request
    assert_equal "The body is not valid JSON", json["error"]

    post_json TICKETS, open_body(message: "a" * 70_000), login
    assert_response :content_too_large
    assert_equal "The request body is too large", json["error"]
  end

  test "a customer lists only their own tickets, newest activity first, with paging" do
    older = make_ticket(subject: "Older ticket", now: 2.days.ago)
    newer = make_ticket(subject: "Newer ticket", now: 1.hour.ago)
    make_ticket(user: customer_user(id: "8"), subject: "Someone else's")

    get TICKETS, headers: login

    assert_response :ok
    assert_equal [newer.id.to_s, older.id.to_s], json["items"].map { |item| item["id"] }
    assert_equal 2, json["total"]
    assert_equal 1, json["items"].first["messageCount"]
    assert_nil json["items"].first["messages"]

    get TICKETS, params: { pageSize: 1, page: 2 }, headers: login
    assert_equal [older.id.to_s], json["items"].map { |item| item["id"] }
    assert_equal 2, json["totalPages"]

    get TICKETS, params: { pageSize: 51 }, headers: login
    assert_response :bad_request
    assert_equal "pageSize must be 1 to 50", json["error"]

    get TICKETS, params: { status: "LOST" }, headers: login
    assert_equal "status must be OPEN, ANSWERED or CLOSED", json["error"]
  end

  test "another customer's ticket answers 404 for reading, replying and closing" do
    ticket = make_ticket(user: customer_user(id: "8"))

    get "#{TICKETS}/#{ticket.id}", headers: login
    assert_response :not_found
    assert_equal "Ticket not found", json["error"]

    post_json "#{TICKETS}/#{ticket.id}/messages", { body: "Let me in" }, login
    assert_response :not_found
    post_json "#{TICKETS}/#{ticket.id}/close", {}, login
    assert_response :not_found
    assert_equal "OPEN", ticket.reload.status
  end

  test "a customer reply on an answered ticket sends it back to staff" do
    ticket = make_ticket
    ticket.staff_reply!(staff_user, "We are checking with the courier.")

    post_json "#{TICKETS}/#{ticket.id}/messages", { body: "Thanks, any news?" }, login

    assert_response :created
    assert_equal "OPEN", json["status"]
    assert_equal %w[customer staff customer], json["messages"].map { |message| message["from"] }
    assert_equal "Octobazaar support", json["messages"][1]["authorName"]
  end

  test "a customer closes a ticket, gets an email, and can reopen it by replying within 14 days" do
    ticket = make_ticket
    email = stub_email

    post_json "#{TICKETS}/#{ticket.id}/close", {}, login

    assert_response :ok
    assert_equal "CLOSED", json["status"]
    assert_equal "customer", json["closedBy"]
    assert_equal true, json["canReply"]
    assert_requested(email.with { |request| JSON.parse(request.body).values_at("kind", "closedBy") == %w[CLOSED customer] })

    post_json "#{TICKETS}/#{ticket.id}/close", {}, login
    assert_response :conflict
    assert_equal "This ticket is already closed", json["error"]

    post_json "#{TICKETS}/#{ticket.id}/messages", { body: "Sorry, one more thing." }, login
    assert_response :created
    assert_equal "OPEN", json["status"]
    assert_nil json["closedAt"]
  end

  test "after 14 days the closed ticket refuses replies" do
    ticket = make_ticket(now: 20.days.ago)
    ticket.close!("staff", now: 15.days.ago)

    get "#{TICKETS}/#{ticket.id}", headers: login
    assert_equal false, json["canReply"]

    post_json "#{TICKETS}/#{ticket.id}/messages", { body: "Is anyone there?" }, login
    assert_response :conflict
    assert_equal "This ticket closed more than 14 days ago. Open a new ticket instead", json["error"]
  end
end
