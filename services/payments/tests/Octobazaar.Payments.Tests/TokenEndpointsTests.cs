using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;
using Npgsql;
using Octobazaar.Payments.Api;
using Octobazaar.Payments.Data;
using Octobazaar.Payments.Notifications;

namespace Octobazaar.Payments.Tests;

// Runs the real payment routes, the login check and the 404 fallback the same
// way Program.cs wires them, on a free local port. Every case here is answered
// before the database is used, so the connection string points nowhere.
public class TokenEndpointsTests : IAsyncLifetime
{
    private const string Secret = "a-test-secret-that-is-at-least-32-characters";
    private const string NoToken = "Log in first";
    private const string BadToken = "Your login has expired or is not valid, log in again";
    private WebApplication app = null!;
    private HttpClient http = null!;

    private sealed record ErrorBody(string Error);

    // The routes that read a JSON body, with the message for a missing one.
    public static TheoryData<string, string> BodyRoutes => new()
    {
        { "/api/payments/tokens", "Send the card details as JSON" },
        { "/api/payments/tokens/tok_abc/verify-otp", "Send the OTP as JSON" },
    };

    // The same routes, each with a JSON body whose field has the wrong type.
    public static TheoryData<string, string> WrongTypeBodies => new()
    {
        { "/api/payments/tokens", "{\"expMonth\":\"twelve\"}" },
        { "/api/payments/tokens/tok_abc/verify-otp", "{\"otp\":123456}" },
    };

    public static TheoryData<string> AllTokenRoutes => new()
    {
        "/api/payments/tokens",
        "/api/payments/tokens/tok_abc/verify-otp",
        "/api/payments/tokens/tok_abc/resend-otp",
    };

    public async Task InitializeAsync()
    {
        var builder = WebApplication.CreateBuilder();
        builder.Logging.ClearProviders();
        builder.WebHost.UseUrls("http://127.0.0.1:0");

        var settings = new Settings
        {
            Port = 0,
            DbConnection = "Host=127.0.0.1;Port=1;Database=none;Username=none;Password=none",
            KafkaBrokers = ["127.0.0.1:1"],
            JwtSecret = Secret,
            InternalToken = "internal",
            NotificationsUrl = "http://127.0.0.1:1",
            LogLevel = "error",
        };
        builder.Services.AddSingleton(settings);
        builder.Services.AddSingleton(NpgsqlDataSource.Create(settings.DbConnection));
        builder.Services.AddSingleton<CardTokenStore>();
        builder.Services.AddHttpClient<NotificationsClient>();
        builder.Services
            .AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
            .AddJwtBearer(options => LoginCheck.Configure(options, Secret));
        builder.Services.AddAuthorization();

        app = builder.Build();
        app.UseAuthentication();
        app.UseAuthorization();
        app.MapTokenEndpoints();
        app.MapFallback(() => TokenEndpoints.Error(StatusCodes.Status404NotFound, "Not found"));
        await app.StartAsync();

        var address = app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.First();
        http = new HttpClient { BaseAddress = new Uri(address) };
    }

    public async Task DisposeAsync()
    {
        http.Dispose();
        await app.DisposeAsync();
    }

    private static string GoodToken() => Token(Secret);

    private static string Token(string secret) =>
        new JsonWebTokenHandler().CreateToken(new SecurityTokenDescriptor
        {
            Claims = new Dictionary<string, object> { ["sub"] = "7", ["role"] = "customer", ["email"] = "demo.customer@example.com" },
            Issuer = "octobazaar-users",
            Expires = DateTime.UtcNow.AddHours(1),
            SigningCredentials = new SigningCredentials(
                new SymmetricSecurityKey(Encoding.UTF8.GetBytes(secret)), SecurityAlgorithms.HmacSha256),
        });

    // Sends a POST with the Authorization header and body exactly as given.
    private async Task<(HttpStatusCode Status, string? Error)> Post(string path, string? authorization, HttpContent? content)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, path) { Content = content };
        if (authorization is not null)
        {
            request.Headers.TryAddWithoutValidation("Authorization", authorization);
        }
        using var response = await http.SendAsync(request);
        var body = await response.Content.ReadFromJsonAsync<ErrorBody>();
        return (response.StatusCode, body?.Error);
    }

    private static StringContent Body(string text, string? contentType)
    {
        var content = new StringContent(text, Encoding.UTF8);
        content.Headers.ContentType = contentType is null ? null : MediaTypeHeaderValue.Parse(contentType);
        return content;
    }

    // Every way of sending a body the handlers must turn away.
    private static IEnumerable<HttpContent?> UnusableBodies() =>
    [
        null,
        Body("", null),
        Body("", "application/json"),
        Body("cardNumber=4242", "application/x-www-form-urlencoded"),
        Body("{\"cardNumber\":\"4242\"}", "text/plain"),
        Body("null", "application/json"),
    ];

    [Theory]
    [MemberData(nameof(AllTokenRoutes))]
    public async Task No_token_gets_401_whatever_the_body(string path)
    {
        foreach (var content in UnusableBodies().Append(Body("{\"otp\":\"123456\"}", "application/json")))
        {
            var (status, error) = await Post(path, null, content);

            Assert.Equal(HttpStatusCode.Unauthorized, status);
            Assert.Equal(NoToken, error);
        }
    }

    [Theory]
    [MemberData(nameof(AllTokenRoutes))]
    public async Task A_bearer_header_with_nothing_after_it_counts_as_no_token(string path)
    {
        foreach (var authorization in new[] { "Bearer", "Bearer ", "Bearer    " })
        {
            var (status, error) = await Post(path, authorization, null);

            Assert.Equal(HttpStatusCode.Unauthorized, status);
            Assert.Equal(NoToken, error);
        }
    }

    [Theory]
    [MemberData(nameof(AllTokenRoutes))]
    public async Task A_refused_token_gets_401_whatever_the_body(string path)
    {
        var refused = "Bearer " + Token("another-secret-that-is-also-32-characters");

        foreach (var content in new[] { null, Body("{}", "application/json") })
        {
            var (status, error) = await Post(path, refused, content);

            Assert.Equal(HttpStatusCode.Unauthorized, status);
            Assert.Equal(BadToken, error);
        }
    }

    [Theory]
    [MemberData(nameof(BodyRoutes))]
    public async Task A_good_token_with_no_usable_body_gets_400(string path, string message)
    {
        foreach (var content in UnusableBodies())
        {
            var (status, error) = await Post(path, "Bearer " + GoodToken(), content);

            Assert.Equal(HttpStatusCode.BadRequest, status);
            Assert.Equal(message, error);
        }
    }

    [Theory]
    [MemberData(nameof(WrongTypeBodies))]
    public async Task A_good_token_with_broken_json_gets_400(string path, string wrongType)
    {
        foreach (var text in new[] { "{\"cardNumber\":", "not json", wrongType })
        {
            var (status, error) = await Post(path, "Bearer " + GoodToken(), Body(text, "application/json"));

            Assert.Equal(HttpStatusCode.BadRequest, status);
            Assert.Equal("Body is not valid JSON", error);
        }
    }

    [Fact]
    public async Task A_json_body_reaches_the_card_checks()
    {
        // A short card number gets past the body check and is turned away by the card rules.
        var (status, error) = await Post("/api/payments/tokens", "Bearer " + GoodToken(),
            Body("{\"cardNumber\":\"4242\",\"expMonth\":12,\"expYear\":2030,\"cvv\":\"123\",\"nameOnCard\":\"Demo Customer\"}", "application/json; charset=utf-8"));

        Assert.Equal(HttpStatusCode.BadRequest, status);
        Assert.NotEqual("Send the card details as JSON", error);
        Assert.NotEqual("Body is not valid JSON", error);
    }

    [Fact]
    public async Task An_unknown_path_still_gets_404()
    {
        foreach (var authorization in new[] { null, "Bearer " + GoodToken() })
        {
            foreach (var path in new[] { "/api/payments/nothing-here", "/api/payments/tokens/tok_abc/unknown" })
            {
                var (status, error) = await Post(path, authorization, null);

                Assert.Equal(HttpStatusCode.NotFound, status);
                Assert.Equal("Not found", error);
            }
        }
    }
}
