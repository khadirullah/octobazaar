Rails.application.configure do
  config.enable_reloading = false
  # CI loads all the code once, which catches a file that fails to load.
  config.eager_load = ENV["CI"].present?

  config.consider_all_requests_local = true
  config.cache_store = :null_store

  # Rescued errors answer as they would in production.
  config.action_dispatch.show_exceptions = :rescuable

  config.active_support.deprecation = :stderr
  config.action_controller.raise_on_missing_callback_actions = true

  # Log lines would bury the test results, so they go nowhere. The tests
  # that check a log line give Rails a logger of their own.
  config.logger = ActiveSupport::Logger.new(File::NULL)

  # Any host name works in the tests.
  config.hosts.clear
end
