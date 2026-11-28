using System.Text;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.IdentityModel.Tokens;

namespace Octobazaar.Payments.Api;

// Checks the login token the users service signed with the shared JWT_SECRET.
public static class LoginCheck
{
    private const string NoToken = "Log in first";
    private const string BadToken = "Your login has expired or is not valid, log in again";

    public static void Configure(JwtBearerOptions options, string jwtSecret)
    {
        // Keep the claim names as the users service wrote them: sub, email, name, role.
        options.MapInboundClaims = false;
        options.TokenValidationParameters = new TokenValidationParameters
        {
            IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwtSecret)),
            ValidAlgorithms = [SecurityAlgorithms.HmacSha256],
            ValidIssuer = "octobazaar-users",
            ValidateAudience = false,
            // An expired token is refused at once, the same as in the other services.
            ClockSkew = TimeSpan.Zero,
        };
        options.Events = new JwtBearerEvents
        {
            OnChallenge = async context =>
            {
                context.HandleResponse();
                context.Response.StatusCode = StatusCodes.Status401Unauthorized;
                await context.Response.WriteAsJsonAsync(new { error = ChallengeMessage(context) });
            },
        };
    }

    // JwtBearer sets AuthenticateFailure only when a token came and was refused.
    // With no Authorization header, or one that does not start with "Bearer ", it stays null.
    private static string ChallengeMessage(JwtBearerChallengeContext context) =>
        context.AuthenticateFailure is null ? NoToken : BadToken;
}
