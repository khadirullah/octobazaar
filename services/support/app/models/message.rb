# One message in a ticket's thread, from the customer or from staff.
class Message < ApplicationRecord
  ROLES = %w[customer staff].freeze
  BODY_LENGTH = 2..4000

  belongs_to :ticket, inverse_of: :messages

  before_validation { self.body = body.strip if body.is_a?(String) }
  validate :body_has_a_fitting_length
  validates :author_role, inclusion: { in: ROLES }

  # The name a customer sees. Staff answer as the shop, so a customer never
  # sees which staff member wrote.
  def public_author_name
    author_role == "staff" ? "Octobazaar support" : author_name
  end

  def as_customer_json
    { id: id.to_s, from: author_role, authorName: public_author_name, body: body, createdAt: Ticket.iso(created_at) }
  end

  def as_staff_json
    { id: id.to_s, from: author_role, authorName: author_name, authorId: author_id, body: body, createdAt: Ticket.iso(created_at) }
  end

  private

  # Counts characters, not bytes, so "₹" counts as one.
  def body_has_a_fitting_length
    return if body.is_a?(String) && BODY_LENGTH.cover?(body.length)

    errors.add(:base, "message must be #{BODY_LENGTH.min} to #{BODY_LENGTH.max} characters")
  end
end
