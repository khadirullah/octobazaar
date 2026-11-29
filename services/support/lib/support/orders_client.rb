require "json"
require "net/http"

module Support
  # Asks the orders service whether an order belongs to the customer. It calls
  # GET /api/orders/{id} with the customer's own login token, the same way
  # orders reads the cart with the shopper's token. orders answers 404 for
  # anyone else's order, so support never needs a list of who bought what.
  class OrdersClient
    # Returned by #check.
    OWNED = :owned
    NOT_OWNED = :not_owned
    UNAVAILABLE = :unavailable

    def initialize(base_url = Settings.orders_url, open_timeout: 2, read_timeout: 5)
      @base_url = base_url
      @open_timeout = open_timeout
      @read_timeout = read_timeout
    end

    # order_id is already checked to be a whole number. authorization is the
    # customer's "Bearer <token>" header, passed on as it came.
    def check(order_id, authorization)
      uri = URI("#{@base_url}/api/orders/#{order_id}")
      request = Net::HTTP::Get.new(uri)
      request["Authorization"] = authorization
      request["Accept"] = "application/json"

      response = Net::HTTP.start(uri.host, uri.port, use_ssl: uri.scheme == "https",
                                 open_timeout: @open_timeout, read_timeout: @read_timeout) do |http|
        http.request(request)
      end
      result_for(response, order_id)
    rescue StandardError => error
      Rails.logger.warn(message: "orders could not be reached", orderId: order_id, error: error.message)
      UNAVAILABLE
    end

    private

    def result_for(response, order_id)
      case response.code.to_i
      when 200
        id = JSON.parse(response.body)["id"].to_s
        id == order_id.to_s ? OWNED : NOT_OWNED
      when 404, 403
        NOT_OWNED
      else
        Rails.logger.warn(message: "orders answered an order check with an error", orderId: order_id, status: response.code.to_i)
        UNAVAILABLE
      end
    end
  end
end
