# /api/support/me/... for a logged-in customer. A customer only ever sees
# their own tickets. Anyone else's ticket answers 404, the same as a ticket
# that does not exist.
class CustomerTicketsController < ApplicationController
  before_action :require_login

  def index
    page, size = page_params(default_size: 10)
    scope = Ticket.where(user_id: current_user.id).newest_activity_first
    scope = scope.where(status: status_filter) if status_filter
    render json: paged(scope, page, size) { |ticket| ticket.as_customer_json }
  end

  def show
    render json: own_ticket.as_customer_json(with_messages: true)
  end

  # Opening a ticket needs a verified email, the same rule as checkout.
  def create
    unless current_user.email_verified
      return render_error(:forbidden, "Verify your email before opening a ticket")
    end

    ticket = Ticket.open_for(
      current_user,
      subject: body_text(:subject), category: body_text(:category),
      order_id: body_text(:orderId), body: body_text(:message)
    )
    ticket.validate!
    ticket.messages.first.validate!
    return unless order_is_theirs?(ticket.order_id)

    ticket.save!
    Support::Metrics.count(Support::Metrics::TICKETS_OPENED, category: ticket.category)
    Support::Metrics.count(Support::Metrics::MESSAGES, from: "customer")
    Rails.logger.info(message: "ticket opened", ticketId: ticket.id, category: ticket.category, orderId: ticket.order_id)
    render json: ticket.as_customer_json(with_messages: true), status: :created
  end

  def reply
    ticket = own_ticket
    reopened = ticket.with_lock { ticket.customer_reply!(current_user, body_text(:body)) }
    Support::Metrics.count(Support::Metrics::MESSAGES, from: "customer")
    Support::Metrics.count(Support::Metrics::TICKETS_REOPENED, by: "customer") if reopened
    Rails.logger.info(message: "customer replied", ticketId: ticket.id, reopened: reopened)
    render json: ticket.reload.as_customer_json(with_messages: true), status: :created
  end

  def close
    ticket = own_ticket
    ticket.with_lock { ticket.close!("customer") }
    Support::Metrics.count(Support::Metrics::TICKETS_CLOSED, by: "customer")
    Rails.logger.info(message: "ticket closed", ticketId: ticket.id, by: "customer")
    # Saved first, emailed second. A failed email is logged and counted, and
    # the ticket stays closed.
    Support::NotificationsClient.new.send_ticket_email(ticket, "CLOSED", closedBy: "customer", reopenDays: Ticket::REOPEN_DAYS)
    render json: ticket.reload.as_customer_json(with_messages: true)
  end

  private

  def own_ticket
    Ticket.where(user_id: current_user.id).find(params[:id])
  end

  # A linked order must be one of the customer's own. orders answers 404 for
  # anyone else's order, so support asks with the customer's own token.
  def order_is_theirs?(order_id)
    return true if order_id.nil?

    result = Support::OrdersClient.new.check(order_id, request.authorization)
    Support::Metrics.count(Support::Metrics::ORDER_CHECKS, result: result.to_s)
    case result
    when Support::OrdersClient::OWNED
      true
    when Support::OrdersClient::NOT_OWNED
      render_error(:bad_request, "Order #{order_id} is not one of your orders")
      false
    else
      render_error(:service_unavailable, "We could not check the order right now. Try again in a minute")
      false
    end
  end
end
