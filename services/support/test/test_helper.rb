ENV["RAILS_ENV"] ||= "test"
# Fixed test values. The tests never call a real orders or notifications
# service, WebMock answers for them.
ENV["JWT_SECRET"] ||= "test-secret-that-is-at-least-32-characters"
ENV["INTERNAL_TOKEN"] ||= "test-internal-token"
ENV["ORDERS_URL"] ||= "http://orders.test"
ENV["NOTIFICATIONS_URL"] ||= "http://notifications.test"

require_relative "../config/environment"
require "rails/test_help"
require "webmock/minitest"

# Signs tokens the way the users service does.
module TestTokens
  SECRET = ENV.fetch("JWT_SECRET")

  def token_for(id: "7", role: "customer", verified: true, name: "Demo Customer", email: nil,
                expires_at: 1.hour.from_now, secret: SECRET, issuer: "octobazaar-users", algorithm: "HS256")
    claims = {
      sub: id, email: email || "user#{id}@example.com", name: name, role: role, emailVerified: verified,
      iss: issuer, iat: Time.now.to_i, exp: expires_at.to_i,
    }
    JWT.encode(claims, secret, algorithm)
  end

  def login(**options)
    { "Authorization" => "Bearer #{token_for(**options)}" }
  end

  def customer_user(id: "7", name: "Demo Customer")
    Support::LoginToken::User.new(id: id, email: "user#{id}@example.com", name: name, role: "customer", email_verified: true)
  end

  def staff_user
    Support::LoginToken::User.new(id: "1", email: "admin@example.com", name: "Demo Staff", role: "admin", email_verified: true)
  end
end

# Reads a counter, so a test can check by how much it went up.
module MetricReading
  def metric_value(metric, **labels)
    metric.get(labels: labels)
  end
end

module ActiveSupport
  class TestCase
    # One MySQL test database, so the tests run one after another.
    parallelize(workers: 1)

    include TestTokens
    include MetricReading

    # A ticket saved straight to the database, with its first message.
    def make_ticket(user: customer_user, subject: "Where is my parcel?", category: "delivery", order_id: nil,
                    body: "It has been five days since it shipped.", now: Time.current)
      ticket = Ticket.open_for(user, subject: subject, category: category, order_id: order_id, body: body, now: now)
      ticket.save!
      ticket
    end
  end
end

module ActionDispatch
  class IntegrationTest
    def json
      JSON.parse(response.body)
    end

    def post_json(path, body, headers = {})
      post path, params: body.to_json, headers: headers.merge("Content-Type" => "application/json")
    end

    # Lets a staff reply or a close send its email.
    def stub_email(status: 202)
      stub_request(:post, "http://notifications.test/internal/emails/support")
        .to_return(status: status, body: '{"status":"sent"}', headers: { "Content-Type" => "application/json" })
    end
  end
end
