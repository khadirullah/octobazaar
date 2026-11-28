using System.Security.Claims;
using System.Text.Json;
using Octobazaar.Payments.Cards;
using Octobazaar.Payments.Data;
using Octobazaar.Payments.Notifications;
using Octobazaar.Payments.Otp;

namespace Octobazaar.Payments.Api;

public sealed record CreateTokenRequest(string? CardNumber, int? ExpMonth, int? ExpYear, string? Cvv, string? NameOnCard);

public sealed record VerifyOtpRequest(string? Otp);

public sealed record TokenResponse(string Token, string Status, string CardBrand, string CardLast4);

public static class TokenEndpoints
{
    public static void MapTokenEndpoints(this IEndpointRouteBuilder app)
    {
        var payments = app.MapGroup("/api/payments");

        payments.MapGet("/test-cards", () => TestCards.All.Select(card => new
        {
            number = card.DisplayNumber,
            brand = card.Brand,
            result = card.Result,
        }));

        var tokens = payments.MapGroup("/tokens").RequireAuthorization();
        tokens.MapPost("", CreateToken);
        tokens.MapPost("/{token}/verify-otp", VerifyOtp);
        tokens.MapPost("/{token}/resend-otp", ResendOtp);
    }

    // The browser sends the card here and gets back a token. Only the token
    // ever reaches the orders service.
    private static async Task<IResult> CreateToken(
        HttpRequest request, ClaimsPrincipal user, CardTokenStore store,
        NotificationsClient notifications, Settings settings, ILogger<CardTokenStore> logger,
        CancellationToken cancellationToken)
    {
        var (body, bodyError) = await ReadJsonBody<CreateTokenRequest>(request, "Send the card details as JSON", cancellationToken);
        if (body is null)
        {
            return Error(400, bodyError!);
        }

        var now = DateTimeOffset.UtcNow;
        var check = CardRules.Check(new CardInput(body.CardNumber, body.ExpMonth, body.ExpYear, body.Cvv, body.NameOnCard), now);
        if (check.Error is not null)
        {
            PaymentMetrics.CardTokens.WithLabels("rejected").Inc();
            return Error(400, check.Error);
        }

        var card = check.Card!;
        var userId = UserId(user);
        var token = PaymentProcessor.NewId("tok_");
        var needsOtp = card.Behaviour == CardBehaviour.NeedsOtp;
        var code = needsOtp ? OtpRules.NewCode() : null;

        await store.CreateAsync(new CardToken(
            Token: token,
            UserId: userId,
            CardBrand: card.Brand,
            CardLast4: card.Number[^4..],
            Behaviour: card.Behaviour,
            Status: needsOtp ? TokenStatus.OtpRequired : TokenStatus.Active,
            OtpHash: code is null ? null : OtpRules.Hash(code, token, settings.JwtSecret),
            OtpExpiresAt: code is null ? null : now + OtpRules.Lifetime,
            OtpAttempts: 0,
            OtpSentAt: code is null ? null : now,
            CreatedAt: now), check.ExpMonth, check.ExpYear, cancellationToken);

        logger.LogInformation("Card token {Token} made for user {UserId}, {Brand} ending {Last4}",
            token, userId, card.Brand, card.Number[^4..]);

        if (code is not null)
        {
            PaymentMetrics.CardTokens.WithLabels("otp_required").Inc();
            var sent = await notifications.SendCardOtpAsync(Email(user), Name(user), code, cancellationToken);
            if (!sent)
            {
                return Error(502, "Could not send the card OTP email. Ask for a new code.");
            }
        }
        else
        {
            PaymentMetrics.CardTokens.WithLabels("active").Inc();
        }

        return Results.Json(
            new TokenResponse(token, needsOtp ? TokenStatus.OtpRequired : TokenStatus.Active, card.Brand, card.Number[^4..]),
            statusCode: 201);
    }

    private static async Task<IResult> VerifyOtp(
        string token, HttpRequest request, ClaimsPrincipal user, CardTokenStore store,
        Settings settings, CancellationToken cancellationToken)
    {
        var (body, bodyError) = await ReadJsonBody<VerifyOtpRequest>(request, "Send the OTP as JSON", cancellationToken);
        if (body is null)
        {
            return Error(400, bodyError!);
        }

        var cardToken = await store.FindAsync(token, cancellationToken);
        if (cardToken is null || cardToken.UserId != UserId(user))
        {
            return Error(404, "Card token not found");
        }

        var now = DateTimeOffset.UtcNow;
        if (cardToken.IsExpired(now))
        {
            return Error(400, "This card token has expired. Enter the card again.");
        }
        if (cardToken.Status == TokenStatus.Active)
        {
            return Results.Ok(ToResponse(cardToken, TokenStatus.Active));
        }
        if (cardToken.Status != TokenStatus.OtpRequired)
        {
            return Error(409, "This card token has already been used");
        }

        var state = new OtpState(cardToken.OtpHash, cardToken.OtpExpiresAt, cardToken.OtpAttempts);
        switch (OtpRules.Check(state, body.Otp?.Trim(), cardToken.Token, settings.JwtSecret, now))
        {
            case OtpResult.Correct:
                await store.ActivateAsync(cardToken.Token, cancellationToken);
                return Results.Ok(ToResponse(cardToken, TokenStatus.Active));

            case OtpResult.Expired:
                return Error(400, "This OTP has expired. Ask for a new code.");

            case OtpResult.TooManyTries:
                return Error(400, "Too many wrong tries. Ask for a new code.");

            case OtpResult.NoCode:
                return Error(400, "No OTP is waiting for this card. Ask for a new code.");

            default:
                await store.CountWrongOtpAsync(cardToken.Token, cancellationToken);
                var triesLeft = OtpRules.MaxAttempts - cardToken.OtpAttempts - 1;
                return Error(400, triesLeft > 0
                    ? $"Wrong code. {triesLeft} {(triesLeft == 1 ? "try" : "tries")} left."
                    : "Wrong code. That was the last try, so ask for a new code.");
        }
    }

    private static async Task<IResult> ResendOtp(
        string token, ClaimsPrincipal user, CardTokenStore store, NotificationsClient notifications,
        Settings settings, CancellationToken cancellationToken)
    {
        var cardToken = await store.FindAsync(token, cancellationToken);
        if (cardToken is null || cardToken.UserId != UserId(user))
        {
            return Error(404, "Card token not found");
        }

        var now = DateTimeOffset.UtcNow;
        if (cardToken.IsExpired(now))
        {
            return Error(400, "This card token has expired. Enter the card again.");
        }
        if (cardToken.Status != TokenStatus.OtpRequired)
        {
            return Error(409, "This card does not need an OTP now");
        }

        var wait = OtpRules.SecondsUntilResend(cardToken.OtpSentAt, now);
        if (wait > 0)
        {
            return Error(429, $"Wait {wait} seconds before asking for a new code");
        }

        var code = OtpRules.NewCode();
        await store.SaveNewOtpAsync(cardToken.Token, OtpRules.Hash(code, cardToken.Token, settings.JwtSecret), now + OtpRules.Lifetime, now, cancellationToken);

        if (!await notifications.SendCardOtpAsync(Email(user), Name(user), code, cancellationToken))
        {
            return Error(502, "Could not send the card OTP email. Try again in a minute.");
        }
        return Results.Ok(new { message = "A new code is on its way" });
    }

    // The handlers read their JSON body here instead of taking it as a parameter.
    // A body parameter makes routing skip the endpoint when the request has no
    // JSON content type, and then the 404 fallback answers before the login check.
    // Returns the body, or null and the message for the 400 answer.
    private static async Task<(T? Body, string? Error)> ReadJsonBody<T>(
        HttpRequest request, string missingMessage, CancellationToken cancellationToken) where T : class
    {
        if (!request.HasJsonContentType() || request.ContentLength == 0)
        {
            return (null, missingMessage);
        }
        try
        {
            var body = await request.ReadFromJsonAsync<T>(cancellationToken);
            return body is null ? (null, missingMessage) : (body, null);
        }
        catch (JsonException)
        {
            return (null, "Body is not valid JSON");
        }
    }

    private static TokenResponse ToResponse(CardToken token, string status) =>
        new(token.Token, status, token.CardBrand, token.CardLast4);

    // The JWT claims keep their short names (sub, email, name) because the
    // handler is set up not to rename them.
    private static string UserId(ClaimsPrincipal user) => user.FindFirstValue("sub") ?? "";

    private static string Email(ClaimsPrincipal user) => user.FindFirstValue("email") ?? "";

    private static string Name(ClaimsPrincipal user) => user.FindFirstValue("name") ?? "";

    public static IResult Error(int status, string message) => Results.Json(new { error = message }, statusCode: status);
}
