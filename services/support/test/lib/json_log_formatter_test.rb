require "test_helper"

class JsonLogFormatterTest < ActiveSupport::TestCase
  def line(message, severity: "INFO")
    JSON.parse(Support::JsonLogFormatter.new.call(severity, Time.utc(2026, 11, 29, 10, 15, 0), nil, message))
  end

  test "writes time, level, service and message, then the fields" do
    result = line({ message: "ticket opened", ticketId: 42 })

    assert_equal({ "time" => "2026-11-29T10:15:00.000Z", "level" => "info", "service" => "support",
                   "message" => "ticket opened", "ticketId" => 42 }, result)
    assert_equal "warn", line("careful", severity: "WARN")["level"]
    assert_equal "plain text", line("plain text")["message"]
  end

  test "never writes a token, a secret or the internal token" do
    result = line({
      message: "debug", authorization: "Bearer abc.def.ghi", "X-Internal-Token" => "shh",
      jwtSecret: "s3cret", headers: { "Authorization" => "Bearer abc" }, note: "sent Bearer abc.def.ghi to orders",
    })

    assert_equal "[FILTERED]", result["authorization"]
    assert_equal "[FILTERED]", result["X-Internal-Token"]
    assert_equal "[FILTERED]", result["jwtSecret"]
    assert_equal "[FILTERED]", result["headers"]["Authorization"]
    assert_equal "sent Bearer [FILTERED] to orders", result["note"]
    assert_equal "Bearer [FILTERED]", line("Bearer abc.def")["message"]
  end
end
