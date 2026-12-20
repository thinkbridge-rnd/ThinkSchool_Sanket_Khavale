
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Data.SqlClient;
using QuotesApi.Abstractions;
using QuotesApi.Data;

namespace QuotesApi.Tests;

public sealed class CustomWebApplicationFactory
    : WebApplicationFactory<global::Program>
{
    private readonly string _connectionString;

    public const string RegistrationSecret = "test-registration-secret";

    public FakeClock Clock { get; } =
        new(new DateTimeOffset(2026, 12, 8, 12, 0, 0, TimeSpan.Zero));

    public CustomWebApplicationFactory(SqlServerTestFixture fixture)
    {
        var databaseName = $"QuotesTests_{Guid.NewGuid():N}";

        var connectionStringBuilder =
            new SqlConnectionStringBuilder(fixture.ConnectionString)
            {
                InitialCatalog = databaseName
            };

        _connectionString = connectionStringBuilder.ConnectionString;
    }

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Development");
        builder.UseSetting("ConnectionStrings:Quotes", _connectionString);
        builder.UseSetting("Registration:Secret", RegistrationSecret);
        builder.UseSetting("Database:MigrateOnStartup", "true");

        foreach (var setting in AuthTestHelpers.JwtSettings)
        {
            builder.UseSetting(setting.Key, setting.Value);
        }

        foreach (var setting in AuthTestHelpers.SeedUserSettings)
        {
            builder.UseSetting(setting.Key, setting.Value);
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
