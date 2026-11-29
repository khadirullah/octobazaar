require "test_helper"

class NotificationsClientTest < ActiveSupport::TestCase
  URL = "http://notifications.test/internal/emails/support".freeze

  setup do
    @ticket = make_ticket(subject: "Where is my parcel?")
    @client = Support::NotificationsClient.new("http://notifications.test", "test-internal-token")
  end

  test "sends the email with the internal token and counts it" do
    stub = stub_request(:post, URL)
      .with(
        headers: { "X-Internal-Token" => "test-internal-token", "Content-Type" => "application/json" },
        body: {
          to: "user7@example.com", name: "Demo Customer", ticketNumber: @ticket.id.to_s,
          subject: "Where is my parcel?", kind: "STAFF_REPLY", message: "It arrives tomorrow.",
        }.to_json
      )
      .to_return(status: 202, body: '{"status":"sent"}')
    sent_before = metric_value(Support::Metrics::EMAILS_SENT, kind: "STAFF_REPLY")

    assert @client.send_ticket_email(@ticket, "STAFF_REPLY", message: "It arrives tomorrow.")

    assert_requested stub
    assert_equal sent_before + 1, metric_value(Support::Metrics::EMAILS_SENT, kind: "STAFF_REPLY")
  end

  test "a refused email returns false, counts the failure and logs it" do
    stub_request(:post, URL).to_return(status: 502, body: '{"error":"The mail server did not accept the email"}')
    failed_before = metric_value(Support::Metrics::EMAILS_FAILED, kind: "CLOSED")

    log = capture_log { assert_equal false, @client.send_ticket_email(@ticket, "CLOSED", closedBy: "staff", reopenDays: 14) }

    assert_equal failed_before + 1, metric_value(Support::Metrics::EMAILS_FAILED, kind: "CLOSED")
    line = JSON.parse(log.lines.last)
    assert_equal "support email failed", line["message"]
    assert_equal "notifications answered HTTP 502", line["error"]
  end

  test "an unreachable notifications service never raises" do
    stub_request(:post, URL).to_raise(Errno::ECONNREFUSED)

    assert_equal false, @client.send_ticket_email(@ticket, "CLOSED", closedBy: "customer", reopenDays: 14)
  end

  def capture_log
    output = StringIO.new
    logger = ActiveSupport::Logger.new(output, level: :info, formatter: Support::JsonLogFormatter.new)
    original = Rails.logger
    Rails.logger = logger
    yield
    output.string
  ensure
    Rails.logger = original
  end
end
