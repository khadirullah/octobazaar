require "prometheus/client"
require "prometheus/client/formats/text"

module Support
  # Prometheus metrics. Every metric carries service="support", like the
  # metrics of the other services.
  #
  # Puma runs one process with several threads, so one set of counters in
  # memory sees every request. Running Puma with several worker processes
  # would split the counts between them.
  module Metrics
    SERVICE = { service: "support" }.freeze

    module_function

    def registry
      @registry ||= Prometheus::Client::Registry.new
    end

    def counter(name, docstring, labels)
      metric = Prometheus::Client::Counter.new(name, docstring: docstring, labels: [:service, *labels], preset_labels: SERVICE)
      registry.register(metric)
    end

    def gauge(name, docstring)
      metric = Prometheus::Client::Gauge.new(name, docstring: docstring, labels: [:service], preset_labels: SERVICE)
      registry.register(metric)
    end

    HTTP_REQUESTS = counter(:http_requests_total, "HTTP requests handled, by method, route and status code", %i[method route status])
    HTTP_DURATION = registry.register(
      Prometheus::Client::Histogram.new(
        :http_request_duration_seconds,
        docstring: "Time spent handling HTTP requests",
        labels: %i[service method route],
        preset_labels: SERVICE,
        buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5]
      )
    )
    TICKETS_OPENED = counter(:support_tickets_opened_total, "Tickets opened by customers, by category", %i[category])
    MESSAGES = counter(:support_messages_total, "Messages written on tickets, by who wrote them: customer or staff", %i[from])
    TICKETS_CLOSED = counter(:support_tickets_closed_total, "Tickets closed, by who closed them: customer or staff", %i[by])
    TICKETS_REOPENED = counter(:support_tickets_reopened_total, "Closed tickets opened again, by a customer reply or by staff", %i[by])
    ORDER_CHECKS = counter(:support_order_checks_total, "Order links checked with the orders service, by result: owned, not_owned or unavailable", %i[result])
    EMAILS_SENT = counter(:support_emails_sent_total, "Emails the notifications service accepted, by kind", %i[kind])
    EMAILS_FAILED = counter(:support_emails_failed_total, "Emails that could not be handed to the notifications service, by kind", %i[kind])

    # What the Go and Python services show about their process. Read from
    # /proc on every scrape, so they need no background thread.
    PROCESS_CPU = gauge(:process_cpu_seconds_total, "CPU time the process used, in seconds")
    PROCESS_MEMORY = gauge(:process_resident_memory_bytes, "Memory the process holds in RAM, in bytes")
    PROCESS_OPEN_FDS = gauge(:process_open_fds, "Open file descriptors")
    PROCESS_START = gauge(:process_start_time_seconds, "When the process started, in seconds since 1970")
    STARTED_AT = Time.now.to_f

    def count(metric, **labels)
      metric.increment(labels: labels)
    end

    def render
      read_process_numbers
      Prometheus::Client::Formats::Text.marshal(registry)
    end

    def read_process_numbers
      PROCESS_CPU.set(Process.clock_gettime(Process::CLOCK_PROCESS_CPUTIME_ID))
      PROCESS_START.set(STARTED_AT.floor)
      status = File.read("/proc/self/status")[/^VmRSS:\s+(\d+) kB/, 1]
      PROCESS_MEMORY.set(status.to_i * 1024) if status
      PROCESS_OPEN_FDS.set(Dir.children("/proc/self/fd").size)
    rescue SystemCallError
      # Not Linux. The process numbers stay as they were.
      nil
    end
  end
end
