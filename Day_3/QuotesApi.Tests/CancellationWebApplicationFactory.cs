using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using QuotesApi.Data;
using QuotesApi.Repositories;

namespace QuotesApi.Tests;

public sealed class CancellationWebApplicationFactory
    : WebApplicationFactory<global::Program>
{
    private readonly string _connectionString;

    public CancellationTestCollectionRepository Repository { get; }

    public CancellationWebApplicationFactory(
        SqlServerTestFixture fixture,
        CancellationPoint cancellationPoint)
    {
        Repository = new CancellationTestCollectionRepository(cancellationPoint);

        var databaseName = $"CancellationTests_{Guid.NewGuid():N}";

        var connectionStringBuilder =
            new SqlConnectionStringBuilder(fixture.ConnectionString)
            {
                InitialCatalog = databaseName
            };

        _connectionString = connectionStringBuilder.ConnectionString;
    }

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseSetting("ConnectionStrings:Quotes", _connectionString);
        builder.UseSetting("Database:MigrateOnStartup", "true");

        foreach (var setting in AuthTestHelpers.JwtSettings)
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

            services.RemoveAll<ICollectionRepository>();
            services.AddSingleton<ICollectionRepository>(Repository);
        });
    }
}