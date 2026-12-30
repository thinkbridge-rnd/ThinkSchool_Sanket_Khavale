
using System.Diagnostics;
using QuotesApi.Endpoints;
using QuotesApi.Infrastructure;
using QuotesApi.Messaging;
using Serilog;
using Serilog.Context;
using OpenTelemetry.Resources;
using OpenTelemetry.Trace;
using Azure.Monitor.OpenTelemetry.Exporter;
using System.Threading.RateLimiting;
using QuotesApi.Abstractions;
using QuotesApi.Services;
using QuotesApi.Repositories;
using QuotesApi.BackgroundJobs;

var builder = WebApplication.CreateBuilder(args);

// Configure Serilog
builder.Host.UseSerilog((context, services, configuration) =>
{
    configuration
        .ReadFrom.Configuration(context.Configuration)
        .ReadFrom.Services(services)
        .Enrich.FromLogContext();
});


var appInsightsConnectionString =
    builder.Configuration["APPLICATIONINSIGHTS_CONNECTION_STRING"]
    ?? builder.Configuration["ApplicationInsights:ConnectionString"];

// Configure OpenTelemetry and export traces to Application Insights
builder.Services.AddOpenTelemetry()
    .ConfigureResource(resource =>
        resource.AddService("QuotesApi"))
    .WithTracing(tracing =>
    {
        tracing
            .AddAspNetCoreInstrumentation()
            .AddEntityFrameworkCoreInstrumentation()
            .AddHttpClientInstrumentation()
            .AddSource("QuotesApi");

        if (!string.IsNullOrWhiteSpace(appInsightsConnectionString))
        {
            tracing.AddAzureMonitorTraceExporter(options =>
            {
                options.ConnectionString = appInsightsConnectionString;
            });
        }
    });
builder.Services.AddSingleton<IClock, SystemClock>();
builder.Services.AddScoped<IQuoteLikeService, QuoteLikeService>();
builder.Services.AddScoped<IQuoteLikeRepository, QuoteLikeRepository>();
builder.Services.AddOpenApi();
builder.Services.AddSingleton<ICollectionExportQueue, CollectionExportQueue>();
builder.Services.AddSingleton<ICollectionExportJobStore, CollectionExportJobStore>();
builder.Services.AddScoped<ICollectionExportProcessor, CollectionExportProcessor>();
builder.Services.AddHostedService<CollectionExportWorker>();
builder.Services.AddMediatR(cfg =>
    cfg.RegisterServicesFromAssembly(typeof(Program).Assembly));
builder.Services.AddResilientHttpClient();
builder.AddInfrastructure();
builder.AddMessaging();
builder.AddJwtAuthentication();

builder.Services.AddRateLimiter(options =>
{
    options.AddPolicy("registration", httpContext =>
        RateLimitPartition.GetFixedWindowLimiter(
            partitionKey: httpContext.Connection.RemoteIpAddress?.ToString()
                ?? "unknown",
            factory: _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = 5,
                Window = TimeSpan.FromMinutes(1),
                QueueLimit = 0,
                AutoReplenishment = true
            }));

    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
});
var app = builder.Build();

await app.ApplyDatabaseMigrationsAsync(app.Lifetime.ApplicationStopping);

// Add OpenTelemetry TraceId to Serilog logs
app.Use(async (ctx, next) =>
{
    var traceId = Activity.Current?.TraceId.ToString()
                  ?? ctx.TraceIdentifier;

    using (LogContext.PushProperty("TraceId", traceId))
    {
        Log.Information("Request started: {Method} {Path}",
            ctx.Request.Method,
            ctx.Request.Path);

        await next();

        Log.Information(
            "Request completed: {Method} {Path} with status {StatusCode}",
            ctx.Request.Method,
            ctx.Request.Path,
            ctx.Response.StatusCode);
    }
});

app.UseExceptionHandler();
app.UseStatusCodePages();
app.UseRouting();
app.UseRateLimiter();
app.UseAuthentication();
app.UseAuthorization();


app.MapOpenApi();


app.MapGet("/", () => Results.Ok(new
{
    message = "QuotesApi is running successfully!",
    documentation = "/openapi/v1.json",
    health = "/health"
}))
.AllowAnonymous();

await app.SeedDevelopmentUserAsync(
    app.Lifetime.ApplicationStopping,
    app.Services.GetRequiredService<IClock>());

app.MapAuthEndpoints();
app.MapQuoteEndpoints();
app.MapCollectionEndpoints();
app.MapCollectionExportEndpoints();

// Local health endpoint
app.MapGet("/health", () =>
{
    return Results.Ok(new
    {
        status = "Healthy",
        service = "QuotesApi"
    });
})
.AllowAnonymous();

// Outbound HTTP tracing demonstration
app.MapGet("/api/diagnostics/http-trace", async (
    IHttpClientFactory httpClientFactory,
    CancellationToken cancellationToken) =>
{
    using var client = httpClientFactory.CreateClient(
        HttpResilienceExtensions.ResilientClientName);

    using var response = await client.GetAsync(
        "http://127.0.0.1:8080/health",
        cancellationToken);

    var healthResponse = await response.Content.ReadAsStringAsync(
        cancellationToken);

    return Results.Ok(new
    {
        outboundStatusCode = (int)response.StatusCode,
        healthResponse
    });
})
.AllowAnonymous();

app.Run();

public partial class Program { }
