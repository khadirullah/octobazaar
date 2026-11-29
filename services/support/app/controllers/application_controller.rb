# Shared by the customer and staff routes: login checks, paging and the
# {"error": "..."} answers.
class ApplicationController < ActionController::API
  # A value the client sent that the service refuses. The API answers 400.
  class BadRequest < StandardError; end

  # rescue_from picks the last matching handler, so the catch-all comes first.
  rescue_from StandardError do |error|
    Rails.logger.error(message: "request failed", error: "#{error.class}: #{error.message}")
    render_error(:internal_server_error, "Something went wrong")
  end
  rescue_from BadRequest do |error|
    render_error(:bad_request, error.message)
  end
  rescue_from ActionDispatch::Http::Parameters::ParseError do
    render_error(:bad_request, "The body is not valid JSON")
  end
  rescue_from ActiveRecord::RecordInvalid do |error|
    render_error(:bad_request, error.record.errors.full_messages.first || "Something in the request is not valid")
  end
  rescue_from ActiveRecord::RecordNotFound do
    render_error(:not_found, "Ticket not found")
  end
  rescue_from Ticket::RuleError do |error|
    render_error(:conflict, error.message)
  end

  private

  def render_error(status, message)
    render json: { error: message }, status: status
  end

  def current_user
    return @current_user if defined?(@current_user)

    @current_user = Support::LoginToken.new.user_from_header(request.authorization)
  end

  def require_login
    refuse_login unless current_user
  end

  def require_admin
    if current_user.nil?
      refuse_login
    elsif !current_user.admin?
      render_error(:forbidden, "Admins only")
    end
  end

  # A token that was sent but refused gets its own text, so the caller knows
  # that logging in again fixes it.
  def refuse_login
    if Support::LoginToken.new.token_from_header(request.authorization)
      render_error(:unauthorized, "Your login has expired or is not valid, log in again")
    else
      render_error(:unauthorized, "Log in first")
    end
  end

  # A text field from the JSON body. Anything that is not text counts as
  # missing, so the model's checks answer with their plain message.
  def body_text(name)
    value = params[name]
    case value
    when String then value
    when Integer then value.to_s
    end
  end

  def page_params(default_size:)
    page = whole_number(:page, 1)
    size = whole_number(:pageSize, default_size)
    raise BadRequest, "page must be 1 or more" if page < 1
    raise BadRequest, "pageSize must be 1 to 50" unless (1..50).cover?(size)

    [page, size]
  end

  def whole_number(name, default)
    text = params[name]
    return default if text.blank?
    raise BadRequest, "#{name} must be a whole number" unless text.to_s.match?(/\A[0-9]{1,6}\z/)

    text.to_i
  end

  def status_filter
    status = params[:status].presence
    return nil if status.nil?
    raise BadRequest, "status must be OPEN, ANSWERED or CLOSED" unless Ticket::STATUSES.include?(status)

    status
  end

  # One page of tickets. Each row counts its messages in the same query.
  def paged(scope, page, size, &to_json)
    total = scope.count
    tickets = scope
      .select("tickets.*, (SELECT COUNT(*) FROM messages WHERE messages.ticket_id = tickets.id) AS messages_count")
      .offset((page - 1) * size).limit(size)
    { items: tickets.map(&to_json), page: page, pageSize: size, total: total, totalPages: (total.to_f / size).ceil }
  end
end
