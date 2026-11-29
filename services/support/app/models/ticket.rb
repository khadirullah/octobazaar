# A help ticket: a subject, a category, an optional order and a thread of
# messages between the customer and staff.
#
# Statuses:
#   OPEN      waiting for staff
#   ANSWERED  staff replied, waiting for the customer
#   CLOSED    done. A customer reply within REOPEN_DAYS of the close opens it
#             again. After that the customer opens a new ticket.
class Ticket < ApplicationRecord
  CATEGORIES = %w[order payment delivery return account other].freeze
  STATUSES = %w[OPEN ANSWERED CLOSED].freeze
  REOPEN_DAYS = 14
  SUBJECT_LENGTH = 3..120
  ORDER_ID = /\A[1-9][0-9]{0,18}\z/

  # A change the ticket's status does not allow. The API answers 409.
  class RuleError < StandardError; end

  # The messages are checked on their own, so one bad message gives one plain
  # error instead of "Messages is invalid".
  has_many :messages, -> { order(:id) }, dependent: :delete_all, inverse_of: :ticket, validate: false

  before_validation :tidy_fields
  validate :fields_are_valid

  scope :newest_activity_first, -> { order(last_message_at: :desc, id: :desc) }

  def self.iso(time)
    time&.utc&.iso8601
  end

  # A new ticket with its first message, not saved yet.
  def self.open_for(user, subject:, category:, order_id:, body:, now: Time.current)
    ticket = new(
      user_id: user.id, customer_name: user.name.presence || user.email, customer_email: user.email,
      subject: subject, category: category, order_id: order_id,
      status: "OPEN", last_message_at: now, last_message_from: "customer"
    )
    ticket.messages.build(author_role: "customer", author_id: user.id, author_name: ticket.customer_name, body: body, created_at: now)
    ticket
  end

  def closed?
    status == "CLOSED"
  end

  # The last moment a customer reply can open the closed ticket again.
  def reopen_until
    closed_at && closed_at + REOPEN_DAYS.days
  end

  def customer_can_reply?(now = Time.current)
    !closed? || now < reopen_until
  end

  # A customer reply. It waits for staff again, and opens a closed ticket
  # again within REOPEN_DAYS of the close. Returns true when it reopened.
  def customer_reply!(user, body, now: Time.current)
    unless customer_can_reply?(now)
      raise RuleError, "This ticket closed more than #{REOPEN_DAYS} days ago. Open a new ticket instead"
    end

    reopened = closed?
    add_message!("customer", user, body, now)
    self.closed_at = nil
    self.closed_by = nil
    self.status = "OPEN"
    save!
    reopened
  end

  # A staff reply. The ticket then waits for the customer.
  def staff_reply!(user, body, now: Time.current)
    raise RuleError, "Reopen the ticket before you reply" if closed?

    add_message!("staff", user, body, now)
    self.status = "ANSWERED"
    save!
  end

  # by is "customer" or "staff".
  def close!(by, now: Time.current)
    raise RuleError, "This ticket is already closed" if closed?

    update!(status: "CLOSED", closed_at: now, closed_by: by)
  end

  # Staff can open any closed ticket again, however old.
  def reopen!
    raise RuleError, "This ticket is not closed" unless closed?

    update!(status: "OPEN", closed_at: nil, closed_by: nil)
  end

  def as_customer_json(with_messages: false, now: Time.current)
    json = {
      id: id.to_s,
      subject: subject,
      category: category,
      orderId: order_id,
      status: status,
      createdAt: Ticket.iso(created_at),
      lastMessageAt: Ticket.iso(last_message_at),
      lastMessageFrom: last_message_from,
      closedAt: Ticket.iso(closed_at),
      closedBy: closed_by,
      reopenUntil: Ticket.iso(reopen_until),
      canReply: customer_can_reply?(now),
      messageCount: message_count,
    }
    json[:messages] = messages.map(&:as_customer_json) if with_messages
    json
  end

  def as_staff_json(with_messages: false)
    json = {
      id: id.to_s,
      subject: subject,
      category: category,
      orderId: order_id,
      status: status,
      userId: user_id,
      customerName: customer_name,
      customerEmail: customer_email,
      createdAt: Ticket.iso(created_at),
      lastMessageAt: Ticket.iso(last_message_at),
      lastMessageFrom: last_message_from,
      closedAt: Ticket.iso(closed_at),
      closedBy: closed_by,
      messageCount: message_count,
    }
    json[:messages] = messages.map(&:as_staff_json) if with_messages
    json
  end

  private

  # Lists count their messages in one query, see the controllers. A single
  # ticket counts its loaded thread.
  def message_count
    has_attribute?(:messages_count) ? self[:messages_count].to_i : messages.size
  end

  def add_message!(role, user, body, now)
    message = messages.build(author_role: role, author_id: user.id, author_name: user.name.presence || user.email,
                             body: body, created_at: now)
    raise ActiveRecord::RecordInvalid, message unless message.valid?

    self.last_message_at = now
    self.last_message_from = role
  end

  def tidy_fields
    self.subject = subject.strip if subject.is_a?(String)
    self.category = category.strip.downcase if category.is_a?(String)
    self.order_id = nil if order_id.is_a?(String) && order_id.strip.empty?
    self.order_id = order_id.strip.delete_prefix("#") if order_id.is_a?(String)
  end

  # One plain message per problem, the same style as the other services.
  # Counts characters, not bytes, so "₹" counts as one.
  def fields_are_valid
    unless subject.is_a?(String) && SUBJECT_LENGTH.cover?(subject.length) && !subject.include?("\n")
      errors.add(:base, "subject must be #{SUBJECT_LENGTH.min} to #{SUBJECT_LENGTH.max} characters on one line")
    end
    unless CATEGORIES.include?(category)
      errors.add(:base, "category must be one of #{CATEGORIES.join(', ')}")
    end
    unless order_id.nil? || ORDER_ID.match?(order_id.to_s)
      errors.add(:base, "orderId must be an order number such as 42")
    end
    errors.add(:base, "status must be one of #{STATUSES.join(', ')}") unless STATUSES.include?(status)
  end
end
