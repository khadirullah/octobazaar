require "test_helper"

class OrdersClientTest < ActiveSupport::TestCase
  ORDER_URL = "http://orders.test/api/orders/42".freeze

  def check
    Support::OrdersClient.new("http://orders.test").check("42", "Bearer customer-token")
  end

  test "asks orders with the customer's own token and finds their order" do
    stub_request(:get, ORDER_URL).with(headers: { "Authorization" => "Bearer customer-token" })
      .to_return(status: 200, body: { id: "42", userId: "7", status: "PAID" }.to_json)

    assert_equal :owned, check
  end

  test "someone else's order is a 404 from orders, so it is not theirs" do
    stub_request(:get, ORDER_URL).to_return(status: 404, body: '{"error":"Order not found"}')

    assert_equal :not_owned, check
  end

  test "an answer about another order does not count" do
    stub_request(:get, ORDER_URL).to_return(status: 200, body: { id: "43" }.to_json)

    assert_equal :not_owned, check
  end

  test "an error, a timeout or a refused connection means orders is unavailable" do
    stub_request(:get, ORDER_URL).to_return(status: 500, body: "")
    assert_equal :unavailable, check

    stub_request(:get, ORDER_URL).to_timeout
    assert_equal :unavailable, check

    stub_request(:get, ORDER_URL).to_raise(Errno::ECONNREFUSED)
    assert_equal :unavailable, check
  end
end
