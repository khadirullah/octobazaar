Rails.application.configure do
  # Code loads once at start and never reloads.
  config.enable_reloading = false
  config.eager_load = true

  # Errors answer {"error": "Something went wrong"}, never a stack trace.
  config.consider_all_requests_local = false

  # No HTTPS redirect. The router in front ends TLS, and probes, Prometheus
  # and other services call this service over plain HTTP inside the network.
  config.assume_ssl = false
  config.force_ssl = false

  # No deprecation warnings in the logs.
  config.active_support.report_deprecations = false

  # Rails does not write db/schema.rb after a migration in production.
  config.active_record.dump_schema_after_migration = false

  # Only the id in inspected records, so a log line never shows customer data.
  config.active_record.attributes_for_inspect = [:id]
end
