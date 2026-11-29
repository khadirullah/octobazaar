require "json"

module Support
  # Runs around every request. It refuses bodies over 64 KB, counts the
  # request under its route pattern, times it and writes one log line.
  #
  # The log line has the method, the path, the status and the time taken. It
  # never has the query string or a header, so a login token never reaches
  # the logs.
  class RequestTracker
    MAX_BODY_BYTES = 64 * 1024

    def initialize(app)
      @app = app
    end

    def call(env)
      started = Process.clock_gettime(Process::CLOCK_MONOTONIC)
      status, headers, body = too_large?(env) ? too_large : @app.call(env)
      record(env, status, started)
      [status, headers, body]
    end

    private

    def too_large?(env)
      env["CONTENT_LENGTH"].to_i > MAX_BODY_BYTES
    end

    def too_large
      [413, { "content-type" => "application/json" }, [JSON.generate(error: "The request body is too large")]]
    end

    def record(env, status, started)
      seconds = Process.clock_gettime(Process::CLOCK_MONOTONIC) - started
      method = env["REQUEST_METHOD"]
      path = env["PATH_INFO"].to_s
      route = route_of(env)

      Metrics.count(Metrics::HTTP_REQUESTS, method: method, route: route, status: status.to_s)
      Metrics::HTTP_DURATION.observe(seconds, labels: { method: method, route: route })

      # Probes and scrapes come every few seconds, so they would flood the log.
      return if path.start_with?("/health") || path == "/metrics"

      Rails.logger.info(message: "request", method: method, path: path, status: status.to_i, durationMs: (seconds * 1000).round)
    end

    # The route pattern, such as /api/support/me/tickets/:id, so every ticket
    # counts under one label. A path no route knows counts as "unmatched".
    def route_of(env)
      request = ActionDispatch::Request.new(env)
      pattern = request.route_uri_pattern.to_s.delete_suffix("(.:format)")
      pattern.empty? || request.path_parameters[:controller] == "errors" ? "unmatched" : pattern
    end
  end
end
