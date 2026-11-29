require_relative "boot"

require "rails"
# Only the parts of Rails this API uses. See the README for what was left out.
require "active_model/railtie"
require "active_record/railtie"
require "action_controller/railtie"
require "rails/test_unit/railtie"

# Require the gems listed in Gemfile, including any gems
# you've limited to :test, :development, or :production.
Bundler.require(*Rails.groups)

# The service's own helpers: settings, login tokens, logs, metrics and the
# calls to orders and notifications. The logger and the request tracker are
# needed while Rails starts, before autoloading works, so lib/ loads here.
Dir[File.expand_path("../lib/support/*.rb", __dir__)].sort.each { |file| require file }

module Support
  class Application < Rails::Application
    config.load_defaults 8.1

    # An API with no browser sessions, cookies or views.
    config.api_only = true

    # Times are stored and sent in UTC.
    config.time_zone = "UTC"
    config.active_record.default_timezone = :utc

    # Logs are one JSON object per line on stdout. Rails' own "Started GET"
    # and "Completed 200" lines are replaced by one request line from
    # Support::RequestTracker.
    config.logger = ActiveSupport::Logger.new($stdout, formatter: Support::JsonLogFormatter.new)
    config.log_level = (ENV["RAILS_LOG_LEVEL"].presence || ENV["LOG_LEVEL"].presence || "info").to_sym
    config.middleware.delete Rails::Rack::Logger
    config.middleware.insert 0, Support::RequestTracker

    # Every error answers as {"error": "..."}, the same as the other services.
    config.exceptions_app = ->(env) { ErrorsController.action(:exception).call(env) }
  end
end
