
using System.Net.Http.Headers;
using System.Security.Claims;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;
using QuotesApi.Abstractions;
using QuotesApi.Auth;
using QuotesApi.Data;

namespace Quotes.Tests.Integration;

internal sealed class IntegrationTestApplication : IDisposable
{
    public const string Issuer = "Quotes.Tests.Integration";
    public const string Audience = "Quotes.Tests.Integration";
    public const string SigningKey = "integration-test-key-with-at-least-256-bits";
    public const string SeedEmail = "integration@example.com";
    public const string SeedPassword = "Integration-Test-Password-1";

    private readonly IntegrationWebApplicationFactory _factory;

    public HttpClient Client { get; }
    public IServiceProvider Services => _factory.Services;
    public IntegrationFakeClock Clock => _factory.Clock;

    private IntegrationTestApplication(IntegrationWebApplicationFactory factory)
    {
        _factory = factory;
        Client = factory.CreateClient();
    }

    public static IntegrationTestApplication Start(
        SqlServerFixture fixture,
        bool seedUser = false) =>
        new(new IntegrationWebApplicationFactory(fixture, seedUser));

    public void AuthenticateAs(int userId = 1, bool includeWriteScope = true)
    {
        var claims = new List<Claim>
        {
            new(JwtRegisteredClaimNames.Sub, userId.ToString()),
            new(JwtRegisteredClaimNames.Email, SeedEmail),
            new(JwtRegisteredClaimNames.Jti, Guid.NewGuid().ToString())
        };

        if (includeWriteScope)
        {
            claims.Add(new Claim("scope", "quotes.write"));
        }

        Client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", CreateToken(claims));
    }

    public static string CreateExpiredToken() =>
        CreateToken(
            [new Claim(JwtRegisteredClaimNames.Sub, "1")],
            DateTime.UtcNow.AddMinutes(-10),
            DateTime.UtcNow.AddMinutes(-5));

    private static string CreateToken(
        IEnumerable<Claim> claims,
        DateTime? issuedAt = null,
        DateTime? expires = null)
    {
        var now = DateTime.UtcNow;
        var tokenTime = issuedAt ?? now;

        return new JsonWebTokenHandler().CreateToken(new SecurityTokenDescriptor
        {
            Issuer = Issuer,
            Audience = Audience,
            Subject = new ClaimsIdentity(claims),
            IssuedAt = tokenTime,
            NotBefore = tokenTime,
            Expires = expires ?? now.AddMinutes(15),
            SigningCredentials = new SigningCredentials(
                TokenService.CreateSigningKey(SigningKey),
                SecurityAlgorithms.HmacSha256)
        });
    }

    public void Dispose()
    {
        Client.Dispose();
        _factory.Dispose();
    }
}

internal sealed class IntegrationWebApplicationFactory
    : WebApplicationFactory<global::Program>
{
    private readonly string _connectionString;
    private readonly bool _seedUser;

    public IntegrationFakeClock Clock { get; } =
        new(new DateTimeOffset(2026, 12, 9, 12, 0, 0, TimeSpan.Zero));

    public IntegrationWebApplicationFactory(
        SqlServerFixture fixture,
        bool seedUser)
    {
        var databaseName = $"QuotesIntegration_{Guid.NewGuid():N}";

        var connectionStringBuilder =
            new SqlConnectionStringBuilder(fixture.ConnectionString)
            {
                InitialCatalog = databaseName
            };

        _connectionString = connectionStringBuilder.ConnectionString;
        _seedUser = seedUser;
    }

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Development");
        builder.UseSetting("ConnectionStrings:Quotes", _connectionString);
        builder.UseSetting("Database:MigrateOnStartup", "true");
        builder.UseSetting("Jwt:Issuer", IntegrationTestApplication.Issuer);
        builder.UseSetting("Jwt:Audience", IntegrationTestApplication.Audience);
        builder.UseSetting("Jwt:Key", IntegrationTestApplication.SigningKey);
        builder.UseSetting("Jwt:AccessTokenMinutes", "15");
        builder.UseSetting("Entra:TenantId", "11111111-1111-1111-1111-111111111111");
        builder.UseSetting("Entra:Audience", "integration-test-audience");

        if (_seedUser)
        {
            builder.UseSetting("SeedUser:Email", IntegrationTestApplication.SeedEmail);
            builder.UseSetting("SeedUser:Password", IntegrationTestApplication.SeedPassword);
        }

        builder.ConfigureTestServices(services =>
        {
            services.RemoveAll<ApplicationDbContext>();
            services.RemoveAll<DbContextOptions<ApplicationDbContext>>();
            services.RemoveAll<IDbContextOptionsConfiguration<ApplicationDbContext>>();

            services.AddDbContext<ApplicationDbContext>(options =>
                options.UseSqlServer(
                    _connectionString,
                    sql => sql.MigrationsAssembly(
                        "QuotesApi.SqlServerMigrations")));

            services.RemoveAll<IClock>();
            services.AddSingleton<IClock>(Clock);
        });
    }
}

internal sealed class IntegrationFakeClock(DateTimeOffset utcNow) : IClock
{
    public DateTimeOffset UtcNow { get; set; } = utcNow;
}
