namespace Octobazaar.Payments.Cards;

public sealed record CardInput(string? CardNumber, int? ExpMonth, int? ExpYear, string? Cvv, string? NameOnCard);

// Either Card is set and Error is null, or the other way round.
public sealed record CardCheck(TestCard? Card, int ExpMonth, int ExpYear, string? Error)
{
    public static CardCheck Fail(string error) => new(null, 0, 0, error);
}

public static class CardRules
{
    public const string NotATestCardMessage =
        "This is a demo shop. Only the test cards shown at checkout work. Never enter a real card.";

    // Removes the spaces and dashes people type between digit groups.
    // Returns an empty string when anything else is in the way.
    public static string Normalize(string? cardNumber)
    {
        if (string.IsNullOrWhiteSpace(cardNumber))
        {
            return "";
        }
        var digits = cardNumber.Replace(" ", "").Replace("-", "");
        return digits.All(char.IsAsciiDigit) ? digits : "";
    }

    // The Luhn checksum. Every real card number passes it, so it catches most typos.
    // From the right, double every second digit, subtract 9 from any result over 9,
    // add everything up, and the total must end in 0.
    public static bool PassesLuhn(string digits)
    {
        if (digits.Length < 12 || digits.Length > 19 || !digits.All(char.IsAsciiDigit))
        {
            return false;
        }

        var sum = 0;
        var doubleThisDigit = false;
        for (var i = digits.Length - 1; i >= 0; i--)
        {
            var digit = digits[i] - '0';
            if (doubleThisDigit)
            {
                digit *= 2;
                if (digit > 9)
                {
                    digit -= 9;
                }
            }
            sum += digit;
            doubleThisDigit = !doubleThisDigit;
        }
        return sum % 10 == 0;
    }

    // The card brand from its first digits.
    public static string BrandOf(string digits)
    {
        if (digits.StartsWith('4'))
        {
            return "Visa";
        }
        if (digits.Length >= 2 && int.TryParse(digits[..2], out var firstTwo) && firstTwo is >= 51 and <= 55)
        {
            return "Mastercard";
        }
        if (digits.Length >= 4 && int.TryParse(digits[..4], out var firstFour) && firstFour is >= 2221 and <= 2720)
        {
            return "Mastercard";
        }
        if (digits.StartsWith("34") || digits.StartsWith("37"))
        {
            return "Amex";
        }
        return "Card";
    }

    // A card works up to the last day of its expiry month.
    public static bool IsExpired(int expMonth, int expYear, DateTimeOffset now)
    {
        var lastValidMonth = new DateTimeOffset(expYear, expMonth, 1, 0, 0, 0, TimeSpan.Zero);
        var firstMonthAfter = lastValidMonth.AddMonths(1);
        return now >= firstMonthAfter;
    }

    public static bool IsValidCvv(string? cvv) =>
        cvv is not null && cvv.Length == 3 && cvv.All(char.IsAsciiDigit);

    // Runs every check in the order a shopper would want to hear about it.
    public static CardCheck Check(CardInput input, DateTimeOffset now)
    {
        if (string.IsNullOrWhiteSpace(input.NameOnCard))
        {
            return CardCheck.Fail("Enter the name on the card");
        }

        var digits = Normalize(input.CardNumber);
        if (!PassesLuhn(digits))
        {
            return CardCheck.Fail("Card number is not valid");
        }

        var card = TestCards.Find(digits);
        if (card is null)
        {
            return CardCheck.Fail(NotATestCardMessage);
        }

        if (input.ExpMonth is not (>= 1 and <= 12))
        {
            return CardCheck.Fail("Expiry month must be 1 to 12");
        }
        if (input.ExpYear is null || input.ExpYear < 0 || input.ExpYear > 9999)
        {
            return CardCheck.Fail("Expiry year is not valid");
        }
        // A two-digit year such as 29 means 2029.
        var expYear = input.ExpYear.Value < 100 ? 2000 + input.ExpYear.Value : input.ExpYear.Value;
        if (IsExpired(input.ExpMonth.Value, expYear, now))
        {
            return CardCheck.Fail("Card has expired");
        }

        if (!IsValidCvv(input.Cvv))
        {
            return CardCheck.Fail("CVV must be 3 digits");
        }

        return new CardCheck(card, input.ExpMonth.Value, expYear, null);
    }
}
