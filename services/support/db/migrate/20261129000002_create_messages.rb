class CreateMessages < ActiveRecord::Migration[8.1]
  def change
    create_table :messages do |t|
      t.references :ticket, null: false, foreign_key: true
      # customer or staff
      t.string :author_role, null: false, limit: 10
      t.string :author_id, null: false, limit: 40
      t.string :author_name, null: false, limit: 100
      t.text :body, null: false

      t.datetime :created_at, null: false
    end
  end
end
