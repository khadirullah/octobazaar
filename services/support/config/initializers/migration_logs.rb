# Rails prints each migration step as plain text, such as "-- create_table".
# In production the JSON line "Migrating to CreateTickets" says enough, and
# every line stays JSON for the log collector. The db:migrate task decides
# from the VERBOSE variable, so this sets its default. VERBOSE=true brings
# the plain lines back for one run.
ENV["VERBOSE"] ||= "false" if Rails.env.production?
