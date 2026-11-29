# Rails writes "Processing by ..." and "Completed 200 OK" for every request.
# Support::RequestTracker writes one JSON line per request instead.
ActiveSupport.on_load(:action_controller) do
  ActionController::LogSubscriber.detach_from :action_controller
end
