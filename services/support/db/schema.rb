# This file is auto-generated from the current state of the database. Instead
# of editing this file, please use the migrations feature of Active Record to
# incrementally modify your database, and then regenerate this schema definition.
#
# This file is the source Rails uses to define your schema when running `bin/rails
# db:schema:load`. When creating a new database, `bin/rails db:schema:load` tends to
# be faster and is potentially less error prone than running all of your
# migrations from scratch. Old migrations may fail to apply correctly if those
# migrations use external dependencies or application code.
#
# It's strongly recommended that you check this file into your version control system.

ActiveRecord::Schema[8.1].define(version: 2026_11_29_000002) do
  create_table "messages", charset: "utf8mb4", collation: "utf8mb4_0900_ai_ci", force: :cascade do |t|
    t.bigint "ticket_id", null: false
    t.string "author_role", limit: 10, null: false
    t.string "author_id", limit: 40, null: false
    t.string "author_name", limit: 100, null: false
    t.text "body", null: false
    t.datetime "created_at", null: false
    t.index ["ticket_id"], name: "index_messages_on_ticket_id"
  end

  create_table "tickets", charset: "utf8mb4", collation: "utf8mb4_0900_ai_ci", force: :cascade do |t|
    t.string "user_id", limit: 40, null: false
    t.string "customer_name", limit: 100, null: false
    t.string "customer_email", limit: 190, null: false
    t.string "subject", limit: 120, null: false
    t.string "category", limit: 20, null: false
    t.string "order_id", limit: 20
    t.string "status", limit: 10, default: "OPEN", null: false
    t.datetime "last_message_at", null: false
    t.string "last_message_from", limit: 10, null: false
    t.datetime "closed_at"
    t.string "closed_by", limit: 10
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["category", "last_message_at"], name: "index_tickets_on_category_and_last_message_at"
    t.index ["order_id"], name: "index_tickets_on_order_id"
    t.index ["status", "last_message_at"], name: "index_tickets_on_status_and_last_message_at"
    t.index ["user_id", "last_message_at"], name: "index_tickets_on_user_id_and_last_message_at"
  end

  add_foreign_key "messages", "tickets"
end
