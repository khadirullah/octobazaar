# Answers for paths no route knows, and for errors Rails catches outside the
# controllers. Every answer is {"error": "..."}, like the rest of the API.
class ErrorsController < ActionController::API
  METHODS = %w[GET POST PUT PATCH DELETE].freeze

  # A known path with the wrong method gets 405, any other path 404.
  def not_found
    if known_with_another_method?(request.path)
      render json: { error: "Method not allowed" }, status: :method_not_allowed
    else
      render json: { error: "Not found" }, status: :not_found
    end
  end

  # Rails calls this through config.exceptions_app.
  def exception
    error = request.env["action_dispatch.exception"]
    status = ActionDispatch::ExceptionWrapper.status_code_for_exception(error.class.name)
    message =
      case status
      when 400 then "The request is not valid"
      when 404 then "Not found"
      when 405 then "Method not allowed"
      else "Something went wrong"
      end
    Rails.logger.error(message: "request failed", error: error.class.name) if status >= 500
    render json: { error: message }, status: status
  end

  private

  def known_with_another_method?(path)
    METHODS.any? do |verb|
      next false if verb == request.request_method

      route = Rails.application.routes.recognize_path(path, method: verb)
      route[:controller] != "errors"
    rescue ActionController::RoutingError
      false
    end
  end
end
