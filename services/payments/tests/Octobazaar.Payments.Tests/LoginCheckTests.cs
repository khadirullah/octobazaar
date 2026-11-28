using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;
using Octobazaar.Payments.Api;

namespace Octobazaar.Payments.Tests;

// Runs a small web app with the same login check as payments, on a free local port.
public class LoginCheckTests : IAsyncLifetime
{
    private const string Secret = "a-test-secret-that-is-at-least-32-characters";
    private WebApplication app = null!;
    private HttpClient http = null!;

    private sealed record ErrorBody(string Error);

    public async Task InitializeAsync()
    {
        var builder = WebApplication.CreateBuilder();
        builder.Logging.ClearProviders();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Services
            .AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
            .AddJwtBearer(options => LoginCheck.Configure(options, Secret));
        builder.Services.AddAuthorization();

        app = builder.Build();
        app.UseAuthentication();
        app.UseAuthorization();
        app.MapGet("/private", () => "ok").RequireAuthorization();
        await app.StartAsync();

        var address = app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.First();
        http = new HttpClient { BaseAddress = new Uri(address) };
    }

    public async Task DisposeAsync()
    {
        http.Dispose();
        await app.DisposeAsync();
    }

    private static string Token(string secret, DateTime expires, string issuer = "octobazaar-users") =>
        new JsonWebTokenHandler().CreateToken(new SecurityTokenDescriptor
        {
            Claims = new Dictionary<string, object> { ["sub"] = "7", ["role"] = "customer" },
            Issuer = issuer,
            NotBefore = expires.AddHours(-2),
            IssuedAt = expires.AddHours(-2),
            Expires = expires,
            SigningCredentials = new SigningCredentials(
                new SymmetricSecurityKey(Encoding.UTF8.GetBytes(secret)), SecurityAlgorithms.HmacSha256),
        });

    private async Task<(HttpStatusCode Status, string? Error)> Get(AuthenticationHeaderValue? authorization)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, "/private");
        request.Headers.Authorization = authorization;
        using var response = await http.SendAsync(request);
        if (response.StatusCode != HttpStatusCode.Unauthorized)
        {
            return (response.StatusCode, null);
        }
        var body = await response.Content.ReadFromJsonAsync<ErrorBody>();
        return (response.StatusCode, body?.Error);
    }

    [Fact]
    public async Task No_token_asks_the_caller_to_log_in()
    {
        foreach (var authorization in new[] { null, new AuthenticationHeaderValue("Basic", "abc") })
        {
            var (status, error) = await Get(authorization);

            Assert.Equal(HttpStatusCode.Unauthorized, status);
            Assert.Equal("Log in first", error);
        }
    }

    [Fact]
    public async Task A_refused_token_asks_the_caller_to_log_in_again()
    {
        var inAnHour = DateTime.UtcNow.AddHours(1);
        var unsignedHeader = Base64UrlEncoder.Encode("{\"alg\":\"none\",\"typ\":\"JWT\"}");
        var unsignedClaims = Base64UrlEncoder.Encode(
            "{\"sub\":\"7\",\"iss\":\"octobazaar-users\",\"exp\":" + DateTimeOffset.UtcNow.AddHours(1).ToUnixTimeSeconds() + "}");
        var unsigned = unsignedHeader + "." + unsignedClaims + ".";
        var refused = new[]
        {
            Token("another-secret-that-is-also-32-characters", inAnHour),
            Token(Secret, DateTime.UtcNow.AddMinutes(-1)),
            Token(Secret, inAnHour, issuer: "someone-else"),
            unsigned,
            "not.a.token",
        };

        foreach (var token in refused)
        {
            var (status, error) = await Get(new AuthenticationHeaderValue("Bearer", token));

            Assert.Equal(HttpStatusCode.Unauthorized, status);
            Assert.Equal("Your login has expired or is not valid, log in again", error);
        }
    }

    [Fact]
    public async Task A_valid_token_passes()
    {
        var (status, _) = await Get(new AuthenticationHeaderValue("Bearer", Token(Secret, DateTime.UtcNow.AddHours(1))));

        Assert.Equal(HttpStatusCode.OK, status);
    }
}
