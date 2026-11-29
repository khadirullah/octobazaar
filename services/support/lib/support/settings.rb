module Support
  # Reads settings from environment variables, so the same code runs on a
  # laptop, in Docker and in Kubernetes without changes.
  module Settings
    JWT_ISSUER = "octobazaar-users".freeze
    MIN_JWT_SECRET_LENGTH = 32

    module_function

    def jwt_secret
      required("JWT_SECRET")
    end

    def internal_token
      required("INTERNAL_TOKEN")
    end

    def notifications_url
      required("NOTIFICATIONS_URL").chomp("/")
    end

    def orders_url
      required("ORDERS_URL").chomp("/")
    end

    def required(name)
      value = ENV[name]
      raise KeyError, "Missing environment variable #{name}" if value.nil? || value.empty?

      value
    end

    # Runs once when the server starts, from config.ru. The migrate command
    # never gets here, so it needs only the database settings.
    def check!(production: Rails.env.production?)
      names = %w[JWT_SECRET INTERNAL_TOKEN NOTIFICATIONS_URL ORDERS_URL]
      # Rails reads SECRET_KEY_BASE to sign and encrypt things. Production must
      # never fall back to a made-up key, so a missing one stops the start.
      names << "SECRET_KEY_BASE" if production
      missing = names.select { |name| ENV[name].to_s.empty? }
      raise KeyError, "Missing environment variables: #{missing.join(', ')}" if missing.any?

      if jwt_secret.length < MIN_JWT_SECRET_LENGTH
        raise ArgumentError, "JWT_SECRET must be at least #{MIN_JWT_SECRET_LENGTH} characters"
      end
    end
  end
end
