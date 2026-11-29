require "timeout"

# Probes. Live means the process answers. Ready means MySQL answers a query
# within 2 seconds.
class HealthController < ActionController::API
  def live
    render json: { status: "ok" }
  end

  def ready
    Timeout.timeout(2) { ActiveRecord::Base.connection.select_value("SELECT 1") }
    render json: { status: "ok", mysql: "ok" }
  rescue StandardError, Timeout::Error => error
    render json: { status: "not ready", mysql: error.message }, status: :service_unavailable
  end
end
