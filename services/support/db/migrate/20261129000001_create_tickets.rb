class CreateTickets < ActiveRecord::Migration[8.1]
  def change
    create_table :tickets do |t|
      # Who opened it, copied from the login token, so staff see the customer
      # without asking the users service.
      t.string :user_id, null: false, limit: 40
      t.string :customer_name, null: false, limit: 100
      t.string :customer_email, null: false, limit: 190

      t.string :subject, null: false, limit: 120
      t.string :category, null: false, limit: 20
      t.string :order_id, limit: 20

      # OPEN waits for staff, ANSWERED waits for the customer, CLOSED is done.
      t.string :status, null: false, limit: 10, default: "OPEN"
      t.datetime :last_message_at, null: false
      t.string :last_message_from, null: false, limit: 10
      t.datetime :closed_at
      t.string :closed_by, limit: 10

      t.timestamps
    end

    add_index :tickets, [:user_id, :last_message_at]
    add_index :tickets, [:status, :last_message_at]
    add_index :tickets, [:category, :last_message_at]
    add_index :tickets, :order_id
  end
end
