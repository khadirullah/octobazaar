require "test_helper"

class SettingsTest < ActiveSupport::TestCase
  def with_env(changes)
    saved = changes.keys.to_h { |name| [name, ENV[name]] }
    changes.each { |name, value| ENV[name] = value }
    yield
  ensure
    saved.each { |name, value| ENV[name] = value }
  end

  test "production refuses to start without SECRET_KEY_BASE" do
    with_env("SECRET_KEY_BASE" => nil) do
      error = assert_raises(KeyError) { Support::Settings.check!(production: true) }
      assert_equal "Missing environment variables: SECRET_KEY_BASE", error.message
      assert_nil Support::Settings.check!(production: false)
    end
  end

  test "lists every missing setting at once" do
    with_env("INTERNAL_TOKEN" => "", "ORDERS_URL" => nil) do
      error = assert_raises(KeyError) { Support::Settings.check!(production: false) }
      assert_equal "Missing environment variables: INTERNAL_TOKEN, ORDERS_URL", error.message
    end
  end

  test "a JWT_SECRET shorter than 32 characters stops the start" do
    with_env("JWT_SECRET" => "too-short") do
      error = assert_raises(ArgumentError) { Support::Settings.check!(production: false) }
      assert_equal "JWT_SECRET must be at least 32 characters", error.message
    end
  end

  test "service addresses lose a trailing slash" do
    with_env("ORDERS_URL" => "http://orders:8003/") do
      assert_equal "http://orders:8003", Support::Settings.orders_url
    end
  end
end
