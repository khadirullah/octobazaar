# Every path the service answers. docs/api.md describes each one.
Rails.application.routes.draw do
  # No ".json" endings. A path means one thing.
  scope format: false do
    get "/health/live", to: "health#live"
    get "/health/ready", to: "health#ready"
    get "/metrics", to: "metrics#show"

    scope "/api/support", constraints: { id: /[1-9][0-9]{0,18}/ } do
      # A logged-in customer and their own tickets
      get "me/tickets", to: "customer_tickets#index"
      post "me/tickets", to: "customer_tickets#create"
      get "me/tickets/:id", to: "customer_tickets#show"
      post "me/tickets/:id/messages", to: "customer_tickets#reply"
      post "me/tickets/:id/close", to: "customer_tickets#close"

      # Staff
      get "admin/stats", to: "staff_tickets#stats"
      get "admin/tickets", to: "staff_tickets#index"
      get "admin/tickets/:id", to: "staff_tickets#show"
      post "admin/tickets/:id/messages", to: "staff_tickets#reply"
      post "admin/tickets/:id/close", to: "staff_tickets#close"
      post "admin/tickets/:id/reopen", to: "staff_tickets#reopen"
    end
  end

  # Anything else answers 404, or 405 for a known path with the wrong method.
  match "/", to: "errors#not_found", via: :all
  match "*path", to: "errors#not_found", via: :all, format: false
end
