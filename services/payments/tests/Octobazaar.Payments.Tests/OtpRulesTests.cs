using Octobazaar.Payments.Otp;

namespace Octobazaar.Payments.Tests;

public class OtpRulesTests
{
    private const string Key = "a-test-secret-that-is-at-least-32-characters";
    private const string Token = "tok_abc123";
    private static readonly DateTimeOffset Now = new(2026, 11, 28, 10, 0, 0, TimeSpan.Zero);

    private static OtpState StateFor(string code, int attempts = 0, TimeSpan? expiresIn = null) =>
        new(OtpRules.Hash(code, Token, Key), Now + (expiresIn ?? OtpRules.Lifetime), attempts);

    [Fact]
    public void A_new_code_is_six_digits()
    {
        for (var i = 0; i < 200; i++)
        {
            var code = OtpRules.NewCode();
            Assert.Equal(6, code.Length);
            Assert.True(code.All(char.IsAsciiDigit));
        }
    }

    [Fact]
    public void The_code_lives_for_5_minutes_and_allows_5_tries_with_a_60_second_resend_gap()
    {
        Assert.Equal(TimeSpan.FromMinutes(5), OtpRules.Lifetime);
        Assert.Equal(5, OtpRules.MaxAttempts);
        Assert.Equal(TimeSpan.FromSeconds(60), OtpRules.ResendGap);
    }

    [Fact]
    public void The_hash_never_contains_the_code_and_depends_on_the_token()
    {
        var hash = OtpRules.Hash("123456", Token, Key);

        Assert.DoesNotContain("123456", hash);
        Assert.NotEqual(hash, OtpRules.Hash("123456", "tok_other", Key));
        Assert.Equal(hash, OtpRules.Hash("123456", Token, Key));
    }

    [Fact]
    public void The_right_code_is_correct()
    {
        Assert.Equal(OtpResult.Correct, OtpRules.Check(StateFor("482913"), "482913", Token, Key, Now));
    }

    [Theory]
    [InlineData("000000")]
    [InlineData("48291")]
    [InlineData("abcdef")]
    [InlineData("")]
    [InlineData(null)]
    public void Any_other_input_is_wrong(string? entered)
    {
        Assert.Equal(OtpResult.Wrong, OtpRules.Check(StateFor("482913"), entered, Token, Key, Now));
    }

    [Fact]
    public void A_code_for_another_token_does_not_work()
    {
        var state = new OtpState(OtpRules.Hash("482913", "tok_other", Key), Now + OtpRules.Lifetime, 0);

        Assert.Equal(OtpResult.Wrong, OtpRules.Check(state, "482913", Token, Key, Now));
    }

    [Fact]
    public void The_code_stops_working_once_it_expires()
    {
        var state = StateFor("482913", expiresIn: TimeSpan.Zero);

        Assert.Equal(OtpResult.Expired, OtpRules.Check(state, "482913", Token, Key, Now));
    }

    [Fact]
    public void After_5_wrong_tries_even_the_right_code_is_refused()
    {
        Assert.Equal(OtpResult.Correct, OtpRules.Check(StateFor("482913", attempts: 4), "482913", Token, Key, Now));
        Assert.Equal(OtpResult.TooManyTries, OtpRules.Check(StateFor("482913", attempts: 5), "482913", Token, Key, Now));
    }

    [Fact]
    public void No_stored_code_means_there_is_nothing_to_check()
    {
        Assert.Equal(OtpResult.NoCode, OtpRules.Check(new OtpState(null, null, 0), "482913", Token, Key, Now));
    }

    [Fact]
    public void A_new_code_must_wait_60_seconds_after_the_last_one()
    {
        Assert.Equal(0, OtpRules.SecondsUntilResend(null, Now));
        Assert.Equal(60, OtpRules.SecondsUntilResend(Now, Now));
        Assert.Equal(15, OtpRules.SecondsUntilResend(Now.AddSeconds(-45), Now));
        Assert.Equal(1, OtpRules.SecondsUntilResend(Now.AddSeconds(-59.5), Now));
        Assert.Equal(0, OtpRules.SecondsUntilResend(Now.AddSeconds(-60), Now));
    }
}
