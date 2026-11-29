require "json"
require "logger"
require "time"

module Support
  # Writes one JSON object per line, in the same shape as the other services:
  # time, level, service, message, then the fields of the event.
  #
  #   {"time":"2026-11-29T10:15:00.123Z","level":"info","service":"support","message":"ticket opened","ticketId":42}
  #
  # Log a hash to add fields: Rails.logger.info(message: "ticket opened", ticketId: 42)
  class JsonLogFormatter < ::Logger::Formatter
    LEVELS = { "DEBUG" => "debug", "INFO" => "info", "WARN" => "warn", "ERROR" => "error", "FATAL" => "error", "ANY" => "info" }.freeze

    # Field names that never reach the log with their value, whatever logs them.
    SECRET_FIELDS = /authorization|token|secret|passw|cookie|x[-_]internal/i

    # A login token pasted into a message, such as an error from a library.
    BEARER = /Bearer\s+[A-Za-z0-9\-_.=]+/

    def call(severity, time, _progname, message)
      line = {
        "time" => time.utc.iso8601(3),
        "level" => LEVELS.fetch(severity.to_s, "info"),
        "service" => "support",
      }
      case message
      when Hash
        fields = message.transform_keys(&:to_s)
        line["message"] = scrub(fields.delete("message").to_s)
        fields.each { |key, value| line[key] = clean(key, value) }
      when Exception
        line["message"] = scrub(message.message)
        line["error"] = message.class.name
      else
        line["message"] = scrub(message.to_s)
      end
      "#{JSON.generate(line)}\n"
    end

    private

    def clean(key, value)
      return "[FILTERED]" if key.match?(SECRET_FIELDS)

      case value
      when String then scrub(value)
      when Hash then value.to_h { |inner_key, inner| [inner_key.to_s, clean(inner_key.to_s, inner)] }
      when Array then value.map { |item| clean(key, item) }
      else value
      end
    end

    def scrub(text)
      text.gsub(BEARER, "Bearer [FILTERED]")
    end
  end
end
