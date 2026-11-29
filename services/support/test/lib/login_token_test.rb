require "test_helper"

class LoginTokenTest < ActiveSupport::TestCase
  def check(token)
    Support::LoginToken.new(TestTokens::SECRET).user_from(token)
  end

  test "a token from users gives the user" do
    user = check(token_for(id: "7", role: "admin", verified: true, name: "Demo Customer"))

    assert_equal "7", user.id
    assert_equal "user7@example.com", user.email
    assert_equal "Demo Customer", user.name
    assert user.admin?
    assert user.email_verified
  end

  test "an unverified email is passed on as false" do
    assert_equal false, check(token_for(verified: false)).email_verified
  end

  test "expired, foreign, wrongly signed and unsigned tokens are refused" do
    assert_nil check(token_for(expires_at: 1.second.ago))
    assert_nil check(token_for(issuer: "someone-else"))
    assert_nil check(token_for(secret: "another-secret-that-is-32-characters-long"))
    assert_nil check(token_for(algorithm: "HS512"))
    assert_nil check(JWT.encode({ sub: "7", iss: "octobazaar-users", exp: 1.hour.from_now.to_i }, nil, "none"))
    assert_nil check(JWT.encode({ sub: "", iss: "octobazaar-users", exp: 1.hour.from_now.to_i }, TestTokens::SECRET, "HS256"))
    assert_nil check(JWT.encode({ sub: "7", iss: "octobazaar-users" }, TestTokens::SECRET, "HS256"))
    assert_nil check("not-a-token")
  end

  test "the header must say Bearer and hold one token" do
    verifier = Support::LoginToken.new(TestTokens::SECRET)
    token = token_for

    assert_equal "7", verifier.user_from_header("Bearer #{token}").id
    assert_nil verifier.user_from_header(token)
    assert_nil verifier.user_from_header("Basic #{token}")
    assert_nil verifier.user_from_header("Bearer ")
    assert_nil verifier.user_from_header("Bearer a b")
    assert_nil verifier.user_from_header(nil)
  end

  test "the token is read from the header whether or not it is valid" do
    verifier = Support::LoginToken.new(TestTokens::SECRET)

    assert_equal "not-a-token", verifier.token_from_header("Bearer not-a-token")
    assert_equal "a b", verifier.token_from_header("Bearer a b")
    assert_nil verifier.token_from_header("Basic abc")
    assert_nil verifier.token_from_header("Bearer ")
    assert_nil verifier.token_from_header("Bearer    ")
    assert_nil verifier.token_from_header(nil)
  end
end
