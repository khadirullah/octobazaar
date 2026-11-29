require "test_helper"

class MessageTest < ActiveSupport::TestCase
  def build_message(body, role: "customer")
    Message.new(ticket: Ticket.new, author_role: role, author_id: "7", author_name: "Demo Customer", body: body)
  end

  def first_error(record)
    record.validate
    record.errors.full_messages.first
  end

  test "a message is 2 to 4000 characters after the spaces at the ends" do
    assert_nil first_error(build_message("ok"))
    assert_nil first_error(build_message("₹" * 4000))
    assert_equal "Line one\n\nLine three", build_message("  Line one\n\nLine three \n").tap(&:validate).body

    error = "message must be 2 to 4000 characters"
    assert_equal error, first_error(build_message("  a  "))
    assert_equal error, first_error(build_message("a" * 4001))
    assert_equal error, first_error(build_message(nil))
  end

  test "only customers and staff write messages" do
    assert_nil first_error(build_message("Hello there", role: "staff"))
    assert_not build_message("Hello there", role: "robot").valid?
  end
end
