require "test_helper"

class TicketTest < ActiveSupport::TestCase
  def new_ticket(**fields)
    Ticket.open_for(customer_user, subject: "Where is my parcel?", category: "delivery", order_id: nil,
                                   body: "It has been five days.", **fields)
  end

  def first_error(ticket)
    ticket.validate
    ticket.errors.full_messages.first
  end

  test "a new ticket is open, waits for staff and holds the first message" do
    ticket = make_ticket(order_id: "42")

    assert_equal "OPEN", ticket.status
    assert_equal "customer", ticket.last_message_from
    assert_equal "42", ticket.order_id
    assert_equal "user7@example.com", ticket.customer_email
    assert_equal ["It has been five days since it shipped."], ticket.messages.map(&:body)
  end

  test "the subject is 3 to 120 characters on one line, counted as characters" do
    assert_nil first_error(new_ticket(subject: "  Hi!  "))
    assert_equal "Hi!", new_ticket(subject: "  Hi!  ").tap(&:validate).subject
    assert_nil first_error(new_ticket(subject: "₹" * 120))

    message = "subject must be 3 to 120 characters on one line"
    assert_equal message, first_error(new_ticket(subject: "Hi"))
    assert_equal message, first_error(new_ticket(subject: "a" * 121))
    assert_equal message, first_error(new_ticket(subject: "Two\nlines"))
    assert_equal message, first_error(new_ticket(subject: nil))
  end

  test "the category is one of the six" do
    Ticket::CATEGORIES.each { |category| assert_nil first_error(new_ticket(category: category)) }
    assert_nil first_error(new_ticket(category: " Payment "))
    assert_equal "category must be one of order, payment, delivery, return, account, other",
                 first_error(new_ticket(category: "refund"))
  end

  test "the order is optional and is an order number" do
    assert_nil first_error(new_ticket(order_id: nil))
    assert_nil first_error(new_ticket(order_id: ""))
    assert_nil new_ticket(order_id: " ").tap(&:validate).order_id
    assert_equal "42", new_ticket(order_id: "#42").tap(&:validate).order_id
    %w[0 abc 4.2 -1 12345678901234567890].each do |bad|
      assert_equal "orderId must be an order number such as 42", first_error(new_ticket(order_id: bad)), bad
    end
  end

  test "a customer reply on an answered ticket makes it wait for staff again" do
    ticket = make_ticket
    ticket.staff_reply!(staff_user, "We are checking with the courier.")
    assert_equal "ANSWERED", ticket.status
    assert_equal "staff", ticket.last_message_from

    reopened = ticket.customer_reply!(customer_user, "Thanks, any news?")

    assert_equal false, reopened
    assert_equal "OPEN", ticket.reload.status
    assert_equal "customer", ticket.last_message_from
    assert_equal %w[customer staff customer], ticket.messages.map(&:author_role)
  end

  test "staff can reply to an open or answered ticket, not a closed one" do
    ticket = make_ticket
    ticket.staff_reply!(staff_user, "First answer.")
    ticket.staff_reply!(staff_user, "Second answer.")
    assert_equal "ANSWERED", ticket.status

    ticket.close!("staff")
    error = assert_raises(Ticket::RuleError) { ticket.staff_reply!(staff_user, "Third answer.") }
    assert_equal "Reopen the ticket before you reply", error.message
    assert_equal 3, ticket.reload.messages.count
  end

  test "a closed ticket cannot be closed again, and only a closed one can be reopened" do
    ticket = make_ticket
    error = assert_raises(Ticket::RuleError) { ticket.reopen! }
    assert_equal "This ticket is not closed", error.message

    ticket.close!("customer")
    assert_equal "CLOSED", ticket.status
    assert_equal "customer", ticket.closed_by
    error = assert_raises(Ticket::RuleError) { ticket.close!("staff") }
    assert_equal "This ticket is already closed", error.message

    ticket.reopen!
    assert_equal "OPEN", ticket.status
    assert_nil ticket.closed_at
    assert_nil ticket.closed_by
  end

  test "a customer reply within 14 days of the close opens the ticket again" do
    closed_at = Time.utc(2026, 11, 1, 10, 0, 0)
    ticket = make_ticket(now: closed_at - 1.day)
    ticket.close!("staff", now: closed_at)
    assert_equal closed_at + 14.days, ticket.reopen_until

    reopened = ticket.customer_reply!(customer_user, "It broke again.", now: closed_at + 14.days - 1.second)

    assert_equal true, reopened
    assert_equal "OPEN", ticket.reload.status
    assert_nil ticket.closed_at
  end

  test "after 14 days a closed ticket stays closed and the customer opens a new one" do
    closed_at = Time.utc(2026, 11, 1, 10, 0, 0)
    ticket = make_ticket(now: closed_at - 1.day)
    ticket.close!("customer", now: closed_at)

    assert_not ticket.customer_can_reply?(closed_at + 14.days)
    error = assert_raises(Ticket::RuleError) do
      ticket.customer_reply!(customer_user, "It broke again.", now: closed_at + 14.days)
    end
    assert_equal "This ticket closed more than 14 days ago. Open a new ticket instead", error.message
    assert_equal "CLOSED", ticket.reload.status
    assert_equal 1, ticket.messages.count
  end

  test "a reply that is too short saves nothing" do
    ticket = make_ticket
    ticket.staff_reply!(staff_user, "We are on it.")

    error = assert_raises(ActiveRecord::RecordInvalid) { ticket.customer_reply!(customer_user, " x ") }
    assert_equal "message must be 2 to 4000 characters", error.record.errors.full_messages.first
    ticket.reload
    assert_equal "ANSWERED", ticket.status
    assert_equal 2, ticket.messages.count
  end

  test "customers see staff answer as the shop, staff see who wrote" do
    ticket = make_ticket(order_id: "42")
    ticket.staff_reply!(staff_user, "We are checking with the courier.")
    ticket.reload

    customer = ticket.as_customer_json(with_messages: true)
    assert_equal "Octobazaar support", customer[:messages].last[:authorName]
    assert_equal "Demo Customer", customer[:messages].first[:authorName]
    assert_nil customer[:userId]
    assert_nil customer[:customerEmail]
    assert_equal true, customer[:canReply]
    assert_equal 2, customer[:messageCount]
    assert_equal ticket.id.to_s, customer[:id]

    staff = ticket.as_staff_json(with_messages: true)
    assert_equal "Demo Staff", staff[:messages].last[:authorName]
    assert_equal "7", staff[:userId]
    assert_equal "user7@example.com", staff[:customerEmail]
    assert_equal "42", staff[:orderId]
    assert_match(/\A\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z\z/, staff[:createdAt])
  end
end
