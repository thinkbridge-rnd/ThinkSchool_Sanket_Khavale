
using System.Diagnostics;
using QuotesApi.Endpoints;
using QuotesApi.Infrastructure;
using Serilog;
using Serilog.Context;
using OpenTelemetry.Resources;
using OpenTelemetry.Trace;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Azure.Monitor.OpenTelemetry.Exporter;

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

builder.Services.AddOpenApi();
builder.Services.AddResilientHttpClient();
builder.AddInfrastructure();
builder.AddJwtAuthentication();

var app = builder.Build();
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

await app.ApplyDatabaseMigrationsAsync(
    app.Lifetime.ApplicationStopping);

await app.SeedDevelopmentUserAsync(
    app.Lifetime.ApplicationStopping);

app.MapAuthEndpoints();
app.MapQuoteEndpoints();
app.MapCollectionEndpoints();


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
    IServer server,
    CancellationToken cancellationToken) =>
{
    var addresses = server.Features
        .Get<IServerAddressesFeature>()?.Addresses;

    var baseAddress = addresses?
        .FirstOrDefault(address =>
            Uri.TryCreate(address, UriKind.Absolute, out var uri)
            && uri.Scheme == "http");

    if (baseAddress is null)
    {
        return Results.Problem(
            "Could not determine the local HTTP server address.");
    }

    using var client = httpClientFactory.CreateClient(
        HttpResilienceExtensions.ResilientClientName);

    using var response = await client.GetAsync(
        new Uri(new Uri(baseAddress), "/health"),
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
