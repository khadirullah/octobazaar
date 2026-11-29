# Puma serves the API. One process with RAILS_MAX_THREADS threads, so the
# metrics in memory see every request.
threads_count = ENV.fetch("RAILS_MAX_THREADS", 3)
threads threads_count, threads_count

port ENV.fetch("PORT", 8009)

# On SIGTERM Puma stops taking new connections and lets running requests
# finish. After 15 seconds it stops them, like the other services.
force_shutdown_after 15

# A plain SIGTERM is a normal stop, so the process exits with code 0.
raise_exception_on_sigterm false

# Puma's own start and stop lines go out as JSON, like every other log line.
log_formatter do |line|
  require "json"
  JSON.generate(time: Time.now.utc.iso8601(3), level: "info", service: "support", message: line.to_s.strip)
end

pidfile ENV["PIDFILE"] if ENV["PIDFILE"]
