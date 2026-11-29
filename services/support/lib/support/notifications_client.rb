require "json"
require "net/http"

module Support
  # Asks the notifications service to email the customer about their ticket.
  # Support never talks to a mail server itself.
  #
  # A failed email never undoes the reply or the close. The caller saves its
  # change first and calls this afterwards. On a failure this logs the error,
  # counts it in support_emails_failed_total and returns false.
  class NotificationsClient
    PATH = "/internal/emails/support".freeze

    def initialize(base_url = Settings.notifications_url, internal_token = Settings.internal_token,
                   open_timeout: 2, read_timeout: 10)
      @base_url = base_url
      @internal_token = internal_token
      @open_timeout = open_timeout
      @read_timeout = read_timeout
    end

    # kind is STAFF_REPLY or CLOSED. fields are the rest of the body, such as
    # message for a reply or closedBy for a close.
    def send_ticket_email(ticket, kind, **fields)
      body = {
        to: ticket.customer_email,
        name: ticket.customer_name,
        ticketNumber: ticket.id.to_s,
        subject: ticket.subject,
        kind: kind,
        **fields,
      }
      response = post(body)
      if response.is_a?(Net::HTTPSuccess)
        Metrics.count(Metrics::EMAILS_SENT, kind: kind)
        Rails.logger.info(message: "support email sent", kind: kind, ticketId: ticket.id)
        true
      else
        failed(ticket, kind, "notifications answered HTTP #{response.code}")
      end
    rescue StandardError => error
      failed(ticket, kind, error.message)
    end

    private

    def post(body)
      uri = URI("#{@base_url}#{PATH}")
      request = Net::HTTP::Post.new(uri)
      request["Content-Type"] = "application/json"
      request["X-Internal-Token"] = @internal_token
      request.body = JSON.generate(body)
      Net::HTTP.start(uri.host, uri.port, use_ssl: uri.scheme == "https",
                      open_timeout: @open_timeout, read_timeout: @read_timeout) do |http|
        http.request(request)
      end
    end

    def failed(ticket, kind, problem)
      Metrics.count(Metrics::EMAILS_FAILED, kind: kind)
      Rails.logger.error(message: "support email failed", kind: kind, ticketId: ticket.id, error: problem)
      false
    end
  end
end
