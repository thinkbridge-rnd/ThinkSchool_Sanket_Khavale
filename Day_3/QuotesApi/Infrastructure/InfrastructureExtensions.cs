
using Microsoft.EntityFrameworkCore;
using QuotesApi.Data;
using QuotesApi.Middleware;
using QuotesApi.Repositories;
using QuotesApi.Abstractions;
using QuotesApi.Services;
using Microsoft.Data.SqlClient;
using QuotesApi.Performance;

namespace QuotesApi.Infrastructure;

public static class InfrastructureExtensions
{
    public static WebApplicationBuilder AddInfrastructure(
        this WebApplicationBuilder builder)
    {
        var connectionString =
            builder.Configuration.GetConnectionString("Quotes")
            ?? throw new InvalidOperationException(
                "ConnectionStrings:Quotes is not configured.");

        builder.Services.AddDbContext<ApplicationDbContext>(options =>
            options.UseSqlServer(
                connectionString,
                sql => sql.MigrationsAssembly(
                    "QuotesApi.SqlServerMigrations"))
                );
        builder.Services.AddScoped<SqlConnection>(_ =>
            new SqlConnection(connectionString));

        builder.Services.AddSingleton<IClock, SystemClock>();
        builder.Services.AddScoped<IQuoteRepository, QuoteRepository>();
        builder.Services.AddScoped<IPerformanceRepository, PerformanceRepository>();
        builder.Services.AddScoped<IDapperQuoteRepository, DapperQuoteRepository>();
        builder.Services.AddScoped<QuoteReadBenchmark>();
        builder.Services.AddScoped<IPerformanceService, PerformanceService>();
        builder.Services.AddScoped<ICollectionRepository, CollectionRepository>();
        builder.Services.AddTransient<ICollectionNameFormatter, CollectionNameFormatter>();
        builder.Services.AddValidation();
        builder.Services.AddExceptionHandler<ApiExceptionHandler>();
        builder.Services.AddProblemDetails();
        builder.Services.AddTransient<CollectionItemService>();

        return builder;
    }

    public const string MigrateOnStartupKey = "Database:MigrateOnStartup";

    // Applies pending EF Core migrations only when Database:MigrateOnStartup
    // is explicitly true. It defaults to false so normal Development and
    // Production startup never changes the schema on its own.
    public static async Task ApplyDatabaseMigrationsAsync(
        this WebApplication app,
        CancellationToken cancellationToken)
    {
        if (!app.Configuration.GetValue(MigrateOnStartupKey, defaultValue: false))
        {
            return;
        }

        await using var scope = app.Services.CreateAsyncScope();

        var dbContext = scope.ServiceProvider
            .GetRequiredService<ApplicationDbContext>();

        await dbContext.Database.MigrateAsync(cancellationToken);
    }
}
