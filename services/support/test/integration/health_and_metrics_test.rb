require "test_helper"

class HealthAndMetricsTest < ActionDispatch::IntegrationTest
  test "live and ready answer ok while MySQL answers" do
    get "/health/live"
    assert_response :ok
    assert_equal({ "status" => "ok" }, json)

    get "/health/ready"
    assert_response :ok
    assert_equal({ "status" => "ok", "mysql" => "ok" }, json)
  end

  test "ready answers 503 when MySQL fails" do
    connection = ActiveRecord::Base.connection
    connection.define_singleton_method(:select_value) { |*| raise ActiveRecord::ConnectionNotEstablished, "MySQL is down" }
    begin
      get "/health/ready"
    ensure
      connection.singleton_class.remove_method(:select_value)
    end
    assert_response :service_unavailable
    assert_equal({ "status" => "not ready", "mysql" => "MySQL is down" }, json)
  end

  test "metrics count requests by route pattern and carry the service label" do
    ticket = make_ticket
    get "/api/support/me/tickets/#{ticket.id}", headers: login
    get "/no/such/path"

    get "/metrics"

    assert_response :ok
    assert_match %r{\Atext/plain}, response.content_type
    assert_includes response.body,
                    'http_requests_total{service="support",method="GET",route="/api/support/me/tickets/:id",status="200"}'
    assert_includes response.body, 'route="unmatched",status="404"'
    assert_includes response.body, "http_request_duration_seconds_bucket"
    assert_includes response.body, 'process_resident_memory_bytes{service="support"}'
    assert_no_match(/route="[^"]*#{ticket.id}/, response.body)
  end

  test "an unknown path gets 404 and a known path with the wrong method gets 405" do
    get "/api/support/nope"
    assert_response :not_found
    assert_equal({ "error" => "Not found" }, json)

    delete "/api/support/me/tickets"
    assert_response :method_not_allowed
    assert_equal({ "error" => "Method not allowed" }, json)

    get "/api/support/me/tickets/abc", headers: login
    assert_response :not_found
  end

  test "each request writes one JSON log line without the token or the query string" do
    output = StringIO.new
    original = Rails.logger
    Rails.logger = ActiveSupport::Logger.new(output, level: :info, formatter: Support::JsonLogFormatter.new)
    token = token_for
    begin
      get "/api/support/me/tickets?status=OPEN", headers: { "Authorization" => "Bearer #{token}" }
      get "/health/live"
    ensure
      Rails.logger = original
    end

    lines = output.string.lines.map { |text| JSON.parse(text) }
    assert_equal 1, lines.size
    assert_equal({ "level" => "info", "service" => "support", "message" => "request", "method" => "GET",
                   "path" => "/api/support/me/tickets", "status" => 200 },
                 lines.first.except("time", "durationMs"))
    assert_not_includes output.string, token
  end
end
