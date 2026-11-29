Rails.application.configure do
  # Code changes take effect on the next request, without a restart.
  config.enable_reloading = true
  config.eager_load = false

  # Full error reports.
  config.consider_all_requests_local = true

  config.active_support.deprecation = :log

  # A request fails while a migration is waiting to run.
  config.active_record.migration_error = :page_load

  # Any host name works, such as ob-support inside a container network.
  config.hosts.clear

  config.action_controller.raise_on_missing_callback_actions = true
end
