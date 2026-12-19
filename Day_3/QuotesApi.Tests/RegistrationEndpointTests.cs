using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using QuotesApi.Data;

namespace QuotesApi.Tests;

[Collection(SqlServerTestCollection.Name)]
public class RegistrationEndpointTests
{
    private readonly SqlServerTestFixture _fixture;

    public RegistrationEndpointTests(SqlServerTestFixture fixture)
    {
        _fixture = fixture;
    }
    private const string RegisterUrl = "/api/auth/register";
    private const string TestPassword = "StrongPassword123";
    private static HttpClient CreateRegistrationClient(
        CustomWebApplicationFactory factory)
    {
        var client = factory.CreateClient();
        client.DefaultRequestHeaders.Add(
            "X-Registration-Secret",
            CustomWebApplicationFactory.RegistrationSecret);

        return client;
    }

    [Fact]
    public async Task Register_WithValidDetails_Returns201()
    {
        using var factory = new CustomWebApplicationFactory(_fixture);
        using var client = CreateRegistrationClient(factory);

        var response = await client.PostAsJsonAsync(RegisterUrl, new
        {
            email = "newuser@example.com",
            password = TestPassword
        });

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);

        using var body = JsonDocument.Parse(
            await response.Content.ReadAsStringAsync());

        Assert.Equal(
            "newuser@example.com",
            body.RootElement.GetProperty("email").GetString());
    }

    [Fact]
    public async Task Register_WithoutSecret_Returns401()
    {
        using var factory = new CustomWebApplicationFactory(_fixture);
        using var client = factory.CreateClient();

        var response = await client.PostAsJsonAsync(RegisterUrl, new
        {
            email = "newuser@example.com",
            password = TestPassword
        });

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task Register_WithIncorrectSecret_Returns401()
    {
        using var factory = new CustomWebApplicationFactory(_fixture);
        using var client = factory.CreateClient();

        client.DefaultRequestHeaders.Add(
            "X-Registration-Secret",
            "incorrect-secret");

        var response = await client.PostAsJsonAsync(RegisterUrl, new
        {
            email = "newuser@example.com",
            password = TestPassword
        });

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task Register_WithInvalidEmail_Returns400()
    {
        using var factory = new CustomWebApplicationFactory(_fixture);
        using var client = CreateRegistrationClient(factory);

        var response = await client.PostAsJsonAsync(RegisterUrl, new
        {
            email = "not-an-email",
            password = TestPassword
        });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task Register_WithShortPassword_Returns400()
    {
        using var factory = new CustomWebApplicationFactory(_fixture);
        using var client = CreateRegistrationClient(factory);

        var response = await client.PostAsJsonAsync(RegisterUrl, new
        {
            email = "newuser@example.com",
            password = "short"
        });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task Register_WithEmailLongerThan256Characters_Returns400()
    {
        using var factory = new CustomWebApplicationFactory(_fixture);
        using var client = CreateRegistrationClient(factory);

        var response = await client.PostAsJsonAsync(RegisterUrl, new
        {
            email = new string('a', 257),
            password = TestPassword
        });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task Register_WithPasswordLongerThan128Characters_Returns400()
    {
        using var factory = new CustomWebApplicationFactory(_fixture);
        using var client = CreateRegistrationClient(factory);

        var response = await client.PostAsJsonAsync(RegisterUrl, new
        {
            email = "longpassword@example.com",
            password = new string('A', 129)
        });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task Register_WithEmptyEmail_Returns400()
    {
        using var factory = new CustomWebApplicationFactory(_fixture);
        using var client = CreateRegistrationClient(factory);

        var response = await client.PostAsJsonAsync(RegisterUrl, new
        {
            email = "",
            password = TestPassword
        });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task Register_WithEmptyPassword_Returns400()
    {
        using var factory = new CustomWebApplicationFactory(_fixture);
        using var client = CreateRegistrationClient(factory);

        var response = await client.PostAsJsonAsync(RegisterUrl, new
        {
            email = "emptypassword@example.com",
            password = ""
        });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task Register_WithDuplicateEmail_Returns409()
    {
        using var factory = new CustomWebApplicationFactory(_fixture);
        using var client = CreateRegistrationClient(factory);

        var firstResponse = await client.PostAsJsonAsync(RegisterUrl, new
        {
            email = "duplicate@example.com",
            password = TestPassword
        });

        Assert.Equal(HttpStatusCode.Created, firstResponse.StatusCode);

        var secondResponse = await client.PostAsJsonAsync(RegisterUrl, new
        {
            email = "duplicate@example.com",
            password = TestPassword
        });

        Assert.Equal(HttpStatusCode.Conflict, secondResponse.StatusCode);
    }

    [Fact]
    public async Task Register_WithDifferentEmailCasing_Returns409()
    {
        using var factory = new CustomWebApplicationFactory(_fixture);
        using var client = CreateRegistrationClient(factory);

        var firstResponse = await client.PostAsJsonAsync(RegisterUrl, new
        {
            email = "duplicate@example.com",
            password = TestPassword
        });

        Assert.Equal(HttpStatusCode.Created, firstResponse.StatusCode);

        var secondResponse = await client.PostAsJsonAsync(RegisterUrl, new
        {
            email = "DUPLICATE@example.com",
            password = TestPassword
        });

        Assert.Equal(HttpStatusCode.Conflict, secondResponse.StatusCode);
    }

    [Fact]
    public async Task Register_StoresPasswordAsBCryptHash()
    {
        using var factory = new CustomWebApplicationFactory(_fixture);
        using var client = CreateRegistrationClient(factory);

        var response = await client.PostAsJsonAsync(RegisterUrl, new
        {
            email = "hashuser@example.com",
            password = TestPassword
        });

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);

        await using var scope = factory.Services.CreateAsyncScope();

        var dbContext = scope.ServiceProvider
            .GetRequiredService<ApplicationDbContext>();

        var user = await dbContext.Users.SingleAsync(
            item => item.Email == "hashuser@example.com");

        Assert.NotEqual(TestPassword, user.PasswordHash);
        Assert.True(
            BCrypt.Net.BCrypt.Verify(TestPassword, user.PasswordHash));
    }

    [Fact]
    public async Task Register_SixthRequestWithinWindow_Returns429()
    {
        using var factory = new CustomWebApplicationFactory(_fixture);
        using var client = CreateRegistrationClient(factory);

        for (var i = 1; i <= 5; i++)
        {
            var response = await client.PostAsJsonAsync(RegisterUrl, new
            {
                email = $"ratelimit{i}@example.com",
                password = TestPassword
            });

            Assert.Equal(
                HttpStatusCode.Created,
                response.StatusCode);
        }

        var sixthResponse = await client.PostAsJsonAsync(RegisterUrl, new
        {
            email = "ratelimit6@example.com",
            password = TestPassword
        });

        Assert.Equal(
            HttpStatusCode.TooManyRequests,
            sixthResponse.StatusCode);
    }
}
