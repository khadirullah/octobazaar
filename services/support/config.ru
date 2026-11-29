# Puma loads this file when the server starts. Rake tasks such as
# db:migrate never load it.

require_relative "config/environment"

# Stop at once when a setting is missing, instead of failing on the first request.
Support::Settings.check!

run Rails.application
Rails.application.load_server
