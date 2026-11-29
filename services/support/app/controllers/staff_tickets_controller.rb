# /api/support/admin/... for staff. Every route needs an admin login.
class StaffTicketsController < ApplicationController
  before_action :require_admin

  # The inbox, newest activity first, with filters for status and category.
  def index
    page, size = page_params(default_size: 20)
    scope = Ticket.newest_activity_first
    scope = scope.where(status: status_filter) if status_filter
    scope = scope.where(category: category_filter) if category_filter
    render json: paged(scope, page, size) { |ticket| ticket.as_staff_json }
  end

  # How many tickets wait in each status, for the counts on the inbox.
  def stats
    counts = Ticket.group(:status).count
    render json: {
      open: counts.fetch("OPEN", 0),
      answered: counts.fetch("ANSWERED", 0),
      closed: counts.fetch("CLOSED", 0),
      total: counts.values.sum,
    }
  end

  def show
    render json: Ticket.find(params[:id]).as_staff_json(with_messages: true)
  end

  def reply
    ticket = Ticket.find(params[:id])
    ticket.with_lock { ticket.staff_reply!(current_user, body_text(:body)) }
    reply_text = ticket.messages.last.body
    Support::Metrics.count(Support::Metrics::MESSAGES, from: "staff")
    Rails.logger.info(message: "staff replied", ticketId: ticket.id)
    # Saved first, emailed second. A failed email is logged and counted, and
    # the reply stays saved.
    Support::NotificationsClient.new.send_ticket_email(ticket, "STAFF_REPLY", message: reply_text)
    render json: ticket.reload.as_staff_json(with_messages: true), status: :created
  end

  def close
    ticket = Ticket.find(params[:id])
    ticket.with_lock { ticket.close!("staff") }
    Support::Metrics.count(Support::Metrics::TICKETS_CLOSED, by: "staff")
    Rails.logger.info(message: "ticket closed", ticketId: ticket.id, by: "staff")
    Support::NotificationsClient.new.send_ticket_email(ticket, "CLOSED", closedBy: "staff", reopenDays: Ticket::REOPEN_DAYS)
    render json: ticket.reload.as_staff_json(with_messages: true)
  end

  def reopen
    ticket = Ticket.find(params[:id])
    ticket.with_lock { ticket.reopen! }
    Support::Metrics.count(Support::Metrics::TICKETS_REOPENED, by: "staff")
    Rails.logger.info(message: "ticket reopened", ticketId: ticket.id, by: "staff")
    render json: ticket.reload.as_staff_json(with_messages: true)
  end

  private

  def category_filter
    category = params[:category].presence
    return nil if category.nil?
    raise BadRequest, "category must be one of #{Ticket::CATEGORIES.join(', ')}" unless Ticket::CATEGORIES.include?(category)

    category
  end
end
