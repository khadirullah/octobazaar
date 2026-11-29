require "jwt"

module Support
  # Checks the login tokens the users service signs. The signature, the
  # issuer and the expiry are checked here with the shared secret. This
  # service never calls users to check a token.
  class LoginToken
    User = Struct.new(:id, :email, :name, :role, :email_verified, keyword_init: true) do
      def admin?
        role == "admin"
      end
    end

    def initialize(secret = Settings.jwt_secret)
      @secret = secret
    end

    # Reads "Authorization: Bearer <token>" and returns the user, or nil for a
    # missing, expired, badly signed or foreign token.
    def user_from_header(header)
      token = token_from_header(header)
      token ? user_from(token) : nil
    end

    # The token in "Authorization: Bearer <token>", or nil when none was sent.
    # "Bearer" with only spaces after it carries no token. Anything else after
    # "Bearer " counts as a token that was sent, even with a space inside, so a
    # broken token gets the log in again answer.
    def token_from_header(header)
      match = /\ABearer (.+)\z/.match(header.to_s.strip)
      match && match[1].strip
    end

    def user_from(token)
      claims, = JWT.decode(
        token, @secret, true,
        # HS256 only, so a token signed another way, or not signed, is refused.
        algorithm: "HS256",
        iss: Settings::JWT_ISSUER, verify_iss: true,
        required_claims: %w[exp iss sub],
        # An expired token is refused at once, the same as in the other services.
        leeway: 0
      )
      return nil if claims["sub"].to_s.empty?

      User.new(
        id: claims["sub"].to_s,
        email: claims["email"].to_s,
        name: claims["name"].to_s,
        role: claims["role"].to_s,
        email_verified: claims["emailVerified"] == true
      )
    rescue JWT::DecodeError
      nil
    end
  end
end
