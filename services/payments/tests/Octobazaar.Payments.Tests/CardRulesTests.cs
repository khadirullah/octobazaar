using Octobazaar.Payments.Cards;

namespace Octobazaar.Payments.Tests;

public class CardRulesTests
{
    private static readonly DateTimeOffset Now = new(2026, 11, 28, 10, 0, 0, TimeSpan.Zero);

    private static CardInput Card(string number, int? month = 12, int? year = 2030, string? cvv = "123", string? name = "Demo Customer") =>
        new(number, month, year, cvv, name);

    [Theory]
    [InlineData("4242424242424242", true)]
    [InlineData("5555555555554444", true)]
    [InlineData("4000002760003184", true)]
    [InlineData("378282246310005", true)]
    [InlineData("4242424242424241", false)]
    [InlineData("1234567812345678", false)]
    [InlineData("42424242", false)]
    [InlineData("", false)]
    public void Luhn_accepts_only_numbers_with_a_correct_check_digit(string digits, bool expected)
    {
        Assert.Equal(expected, CardRules.PassesLuhn(digits));
    }

    [Theory]
    [InlineData("4242 4242 4242 4242", "4242424242424242")]
    [InlineData("4242-4242-4242-4242", "4242424242424242")]
    [InlineData(" 4242424242424242 ", "4242424242424242")]
    [InlineData("4242 abcd 4242 4242", "")]
    [InlineData(null, "")]
    public void Normalize_strips_spaces_and_dashes_and_rejects_other_characters(string? input, string expected)
    {
        Assert.Equal(expected, CardRules.Normalize(input));
    }

    [Theory]
    [InlineData("4242424242424242", "Visa")]
    [InlineData("5555555555554444", "Mastercard")]
    [InlineData("2223003122003222", "Mastercard")]
    [InlineData("378282246310005", "Amex")]
    [InlineData("6011111111111117", "Card")]
    public void Brand_comes_from_the_first_digits(string digits, string expected)
    {
        Assert.Equal(expected, CardRules.BrandOf(digits));
    }

    [Fact]
    public void Every_test_card_passes_luhn_and_has_the_brand_its_digits_give()
    {
        foreach (var card in TestCards.All)
        {
            Assert.True(CardRules.PassesLuhn(card.Number), card.Number);
            Assert.Equal(CardRules.BrandOf(card.Number), card.Brand);
        }
    }

    [Theory]
    [InlineData("4242 4242 4242 4242", CardBehaviour.Succeeds)]
    [InlineData("5555 5555 5555 4444", CardBehaviour.Succeeds)]
    [InlineData("4000 0027 6000 3184", CardBehaviour.NeedsOtp)]
    [InlineData("4000 0000 0000 0002", CardBehaviour.Declined)]
    [InlineData("4000 0000 0000 9995", CardBehaviour.NotEnoughFunds)]
    [InlineData("4000 0000 0000 0127", CardBehaviour.WrongCvv)]
    public void Each_test_card_has_its_documented_result(string number, CardBehaviour expected)
    {
        var check = CardRules.Check(Card(number), Now);

        Assert.Null(check.Error);
        Assert.Equal(expected, check.Card!.Behaviour);
    }

    [Theory]
    [InlineData(CardBehaviour.Succeeds, null)]
    [InlineData(CardBehaviour.NeedsOtp, null)]
    [InlineData(CardBehaviour.Declined, "Card declined")]
    [InlineData(CardBehaviour.NotEnoughFunds, "Not enough funds")]
    [InlineData(CardBehaviour.WrongCvv, "Wrong CVV")]
    public void Failure_reasons_match_the_contract(CardBehaviour behaviour, string? expected)
    {
        Assert.Equal(expected, TestCards.FailureReason(behaviour));
    }

    [Fact]
    public void A_valid_card_that_is_not_a_test_card_is_turned_away()
    {
        // 4111 1111 1111 1111 passes Luhn but is not on the test list.
        var check = CardRules.Check(Card("4111111111111111"), Now);

        Assert.Equal(CardRules.NotATestCardMessage, check.Error);
    }

    [Fact]
    public void A_number_with_a_typo_is_not_valid()
    {
        Assert.Equal("Card number is not valid", CardRules.Check(Card("4242424242424241"), Now).Error);
    }

    [Theory]
    [InlineData(11, 2026, false)]
    [InlineData(12, 2026, false)]
    [InlineData(10, 2026, true)]
    [InlineData(1, 2027, false)]
    [InlineData(12, 2025, true)]
    public void A_card_works_until_the_end_of_its_expiry_month(int month, int year, bool expired)
    {
        Assert.Equal(expired, CardRules.IsExpired(month, year, Now));
    }

    [Fact]
    public void An_expired_card_is_rejected()
    {
        Assert.Equal("Card has expired", CardRules.Check(Card("4242424242424242", month: 10, year: 2026), Now).Error);
    }

    [Fact]
    public void A_two_digit_year_means_this_century()
    {
        var check = CardRules.Check(Card("4242424242424242", month: 5, year: 29), Now);

        Assert.Null(check.Error);
        Assert.Equal(2029, check.ExpYear);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(13)]
    [InlineData(null)]
    public void The_expiry_month_must_be_1_to_12(int? month)
    {
        Assert.Equal("Expiry month must be 1 to 12", CardRules.Check(Card("4242424242424242", month: month), Now).Error);
    }

    [Theory]
    [InlineData("123", true)]
    [InlineData("000", true)]
    [InlineData("12", false)]
    [InlineData("1234", false)]
    [InlineData("12a", false)]
    [InlineData(null, false)]
    public void The_cvv_is_exactly_3_digits(string? cvv, bool expected)
    {
        Assert.Equal(expected, CardRules.IsValidCvv(cvv));
    }

    [Fact]
    public void A_bad_cvv_is_rejected_with_a_clear_message()
    {
        Assert.Equal("CVV must be 3 digits", CardRules.Check(Card("4242424242424242", cvv: "12"), Now).Error);
    }

    [Fact]
    public void The_name_on_the_card_is_required()
    {
        Assert.Equal("Enter the name on the card", CardRules.Check(Card("4242424242424242", name: " "), Now).Error);
    }

    [Fact]
    public void Test_cards_print_in_groups_of_four()
    {
        Assert.Equal("4242 4242 4242 4242", TestCards.All[0].DisplayNumber);
    }
}
