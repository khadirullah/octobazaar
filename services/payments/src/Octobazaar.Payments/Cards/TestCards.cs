namespace Octobazaar.Payments.Cards;

// What happens when a test card is charged.
public enum CardBehaviour
{
    Succeeds,
    NeedsOtp,
    Declined,
    NotEnoughFunds,
    WrongCvv,
}

public sealed record TestCard(string Number, string Brand, CardBehaviour Behaviour, string Result)
{
    // The number with a space after every 4 digits, the way it is printed on a card.
    public string DisplayNumber => string.Join(' ', Enumerable.Range(0, Number.Length / 4).Select(i => Number.Substring(i * 4, 4)));
}

// The only cards this fake gateway accepts. Every other number is turned away,
// even a real one, so nobody can type a real card into the demo.
public static class TestCards
{
    public static readonly IReadOnlyList<TestCard> All =
    [
        new("4242424242424242", "Visa", CardBehaviour.Succeeds, "Paid"),
        new("5555555555554444", "Mastercard", CardBehaviour.Succeeds, "Paid"),
        new("4000002760003184", "Visa", CardBehaviour.NeedsOtp, "Asks for an OTP by email, then paid"),
        new("4000000000000002", "Visa", CardBehaviour.Declined, "Declined: Card declined"),
        new("4000000000009995", "Visa", CardBehaviour.NotEnoughFunds, "Declined: Not enough funds"),
        new("4000000000000127", "Visa", CardBehaviour.WrongCvv, "Declined: Wrong CVV"),
    ];

    public static TestCard? Find(string digits) => All.FirstOrDefault(card => card.Number == digits);

    // The reason sent with PAYMENT_FAILED, or null when the charge works.
    public static string? FailureReason(CardBehaviour behaviour) => behaviour switch
    {
        CardBehaviour.Declined => "Card declined",
        CardBehaviour.NotEnoughFunds => "Not enough funds",
        CardBehaviour.WrongCvv => "Wrong CVV",
        _ => null,
    };
}
