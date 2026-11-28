namespace Octobazaar.Payments.Notifications;

// Asks the notifications service to email a card OTP.
public sealed class NotificationsClient(HttpClient http, Settings settings, ILogger<NotificationsClient> logger)
{
    public async Task<bool> SendCardOtpAsync(string to, string name, string code, CancellationToken cancellationToken)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, $"{settings.NotificationsUrl}/internal/emails/otp")
        {
            Content = JsonContent.Create(new
            {
                to,
                name,
                code,
                purpose = "CARD_PAYMENT",
                expiresInMinutes = (int)Otp.OtpRules.Lifetime.TotalMinutes,
            }),
        };
        request.Headers.Add("X-Internal-Token", settings.InternalToken);

        try
        {
            using var response = await http.SendAsync(request, cancellationToken);
            if (response.IsSuccessStatusCode)
            {
                PaymentMetrics.OtpEmails.WithLabels("sent").Inc();
                return true;
            }
            logger.LogError("Notifications answered {Status} to a card OTP email", (int)response.StatusCode);
        }
        catch (HttpRequestException error)
        {
            logger.LogError("Could not reach notifications at {Url}: {Message}", settings.NotificationsUrl, error.Message);
        }
        catch (TaskCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            logger.LogError("Notifications did not answer in time");
        }

        PaymentMetrics.OtpEmails.WithLabels("failed").Inc();
        return false;
    }
}
