# Quotes API (Day 3)

A .NET 10 Quotes API with SQLite storage. It supports:

- **Quotes** under `/api/quotes`: paged reads (public), create/update/delete (require a bearer token).
- **Collections** under `/api/collections`: create collections and add or remove quote IDs (public).
- **Auth** under `/api/auth`: login, refresh-token rotation, and logout for the API's own JWTs.

Bearer tokens can come from either the API's own login or a Microsoft Entra ID (Azure AD) tenant. The API accepts both (see [Authentication](#authentication)).

## Requirements

- .NET 10 SDK

## Run

From the repository root:

```sh
dotnet run --project Day_3/QuotesApi/QuotesApi.csproj --launch-profile http
```

The API listens on `http://localhost:5029`. The app uses SQLite (`Data Source=quotes.db`, set in `appsettings.json`) and applies EF Core migrations at startup. OpenAPI is mapped in the Development environment.

## Configuration

| Setting | Where | Notes |
| --- | --- | --- |
| `Jwt:Key` | user-secrets, or `Jwt__Key` env var | Signing key for the API's own JWTs. At least 32 bytes (256 bits), or the app will not start. Never put it in `appsettings.json` or code. |
| `Jwt:Issuer`, `Jwt:Audience` | `appsettings.json` | Both `QuotesApi`. |
| `Jwt:AccessTokenMinutes` | `appsettings.json` | `15`. |
| `Entra:TenantId`, `Entra:Audience` | `appsettings.json` | Required. The app throws at startup if either is missing. Tokens from `https://login.microsoftonline.com/<TenantId>/v2.0` are validated against `Entra:Audience`. |
| `SeedUser:Email`, `SeedUser:Password` | user-secrets (Development only) | Creates one user at startup. The password is stored as a BCrypt hash. |

Set the signing key and seed user with user-secrets:

```sh
dotnet user-secrets set "Jwt:Key" "<at least 32 random characters>" --project Day_3/QuotesApi/QuotesApi.csproj
# Development only
dotnet user-secrets set "SeedUser:Email" "user@example.com" --project Day_3/QuotesApi/QuotesApi.csproj
dotnet user-secrets set "SeedUser:Password" "<your development password>" --project Day_3/QuotesApi/QuotesApi.csproj
```

## Authentication

`POST`, `PUT`, and `DELETE` on `/api/quotes` require a bearer token. `GET` on quotes and all `/api/collections` endpoints are public.

The authentication scheme is chosen per request from the token's `iss` claim:

- Tokens issued by this API (issuer `QuotesApi`) are checked against `Jwt:Key`. The API signs them with HS256.
- Tokens whose issuer starts with the Entra authority (`https://login.microsoftonline.com/<TenantId>/v2.0`) are validated against the Entra signing keys and `Entra:Audience`.
- Requests with no `Bearer` header, or a token that can't be read, use the API's own scheme and get `401`.

Send the token as `Authorization: Bearer <access_token>`. A missing, invalid, or expired token returns `401` with a `WWW-Authenticate: Bearer ...` header.

### Entra ID token configuration

Use placeholders for your own values, and set the matching settings in `appsettings.json` or user-secrets.

| Item | Placeholder | Value |
| --- | --- | --- |
| Tenant ID | `<tenant-id>` | Directory (tenant) ID of your Entra tenant. Used in `Entra:TenantId`. |
| API application (client) ID | `<api-client-id>` | Client ID of the app registration that represents this API. |
| Audience | `<api-client-id>` | Must match `Entra:Audience`. The token's `aud` claim must equal this value. |
| Authority URL | `https://login.microsoftonline.com/<tenant-id>/v2.0` | The token's `iss` claim must start with this value. |
| Required delegated scope | `access_as_user` | Expose this scope on the API app registration and request it when getting the token. |

The token must be an Entra v2 access token issued for this API. The API validates the issuer and audience. It does not check the `access_as_user` scope, so the scope is a convention for clients, not an enforced rule.

### Login

`POST /api/auth/login` with `{ "email": "...", "password": "..." }` returns:

```json
{ "access_token": "<HS256 JWT>", "refresh_token": "<random value>", "expires_in": 900 }
```

A wrong password and an unknown email both return `401`. The password check runs even for unknown emails, so both cases take about the same time.

### Refresh tokens

Refresh tokens are random, opaque values with a seven-day lifetime. The server stores only each token's SHA-256 hash in the `RefreshTokens` table, along with its user, expiry, revocation time, replacement hash, and token-family ID.

- `POST /api/auth/refresh` with `{ "refreshToken": "..." }` rotates the token. If the token is active, the API revokes it, records the replacement, and returns a new access/refresh pair in the same family. Each refresh token is single-use.
- If a rotated token is submitted again, the API treats it as reuse. It revokes every active token in that family, logs a warning in the `RefreshTokenSecurity` category, and returns `401`.
- Unknown, expired, and revoked tokens return `401`.
- `POST /api/auth/logout` with the same body revokes the token if it is active. It returns `200 OK` even if the token is unknown or already revoked. An access JWT that was already issued stays valid until it expires.

Refresh and logout do not need a bearer header.

```bash
curl -i -X POST http://localhost:5029/api/auth/refresh \
  -H "Content-Type: application/json" \
  -d "{\"refreshToken\":\"YOUR_REFRESH_TOKEN\"}"

curl -i -X POST http://localhost:5029/api/auth/logout \
  -H "Content-Type: application/json" \
  -d "{\"refreshToken\":\"YOUR_REFRESH_TOKEN\"}"
```

## Endpoints

| Method | Path | Auth | Result |
| --- | --- | --- | --- |
| GET | `/api/quotes?page=1&size=20` | Public | Page of quotes. `size` must be 1–100. |
| GET | `/api/quotes/{id}` | Public | One quote, or `404`. |
| POST | `/api/quotes` | Bearer | `201 Created`, or `400` for domain validation errors. |
| PUT | `/api/quotes/{id}` | Bearer | Updates the author. `204`, `404`, or `400`. Text cannot be changed. |
| DELETE | `/api/quotes/{id}` | Bearer | Soft-deletes. `204` or `404`. |
| POST | `/api/collections` | Public | Creates a collection. `201 Created`. |
| POST | `/api/collections/{id}/items` | Public | Adds a quote ID to a collection. `200` or `404`. |
| DELETE | `/api/collections/{id}/items/{quoteId}` | Public | Removes a quote ID. `204` or `404`. |

## Verifying the API

Start the API, then try these requests.

1. POST without a token. Expect `401 Unauthorized`:

   ```bash
   curl -i -X POST http://localhost:5029/api/quotes \
     -H "Content-Type: application/json" \
     -d "{\"author\":\"Test Author\",\"text\":\"JWT authentication test\"}"
   ```

2. Log in with the seeded user, then POST with the returned `access_token`. Expect `201 Created`:

   ```bash
   curl -i -X POST http://localhost:5029/api/quotes \
     -H "Content-Type: application/json" \
     -H "Authorization: Bearer YOUR_ACCESS_TOKEN" \
     -d "{\"author\":\"Test Author\",\"text\":\"JWT authentication test\"}"
   ```

3. POST with an expired token. Expect `401 Unauthorized` and a `WWW-Authenticate: Bearer` challenge.

4. Call the API with an Entra token (PowerShell). `$entraToken` must hold an Entra v2 access token for this API, issued with the `access_as_user` delegated scope (see [Entra ID token configuration](#entra-id-token-configuration)). Expect `201 Created`:

   ```powershell
   $entraToken = "<entra-access-token>"

   $headers = @{
       Authorization = "Bearer $entraToken"
   }

   $body = @{
       Author = "Entra ID Test"
       Text = "Testing Microsoft Entra authentication."
   } | ConvertTo-Json

   Invoke-RestMethod `
       -Uri "http://localhost:5029/api/quotes" `
       -Method Post `
       -Headers $headers `
       -ContentType "application/json" `
       -Body $body
   ```

`QuotesApi.http` and `QuotesApi.postman_collection.json` in the project folder contain the same requests. The Postman collection expects `test_email`, `test_password`, and `jwt_key` variables. Keep the real key in a Postman environment and out of source control.

Replace the placeholders with locally generated tokens. Never put real tokens or signing keys in this README.

## Tests

```sh
dotnet test Day_3/QuotesApi.Tests/QuotesApi.Tests.csproj
```

The tests cover login, refresh-token rotation and reuse detection, logout, quote endpoint authorization, and collection behavior.

## Quote business rules

Every quote is created through `Quote.Create(author, text)`, and the author is changed with `quote.ChangeAuthor(author)`. Both return a quote or a `DomainError`, which the API returns as a `400` validation problem.

Enforced in the domain (`Models/Quote.cs`):

- **Author:** 1–200 characters after trimming. Runs of whitespace collapse into one space. It must contain at least one letter or digit (any script) and no control characters.
- **Text:** 1–1000 characters after trimming. It must contain at least one letter or digit and no control characters. Line breaks and tabs are allowed.
- **Text is immutable** after creation. The property has no setter.
- **Soft deletion:** deleting sets `IsDeleted`. The row is kept, and deleted quotes are hidden from normal queries.

These rules reject content such as `"..."` or a zero-width space. They accept short real quotes such as `老子` or `"Jesus wept."`.

### Open business decisions

The rules still accept short values such as author `"a"` with text `"bb"`. Tightening them needs a decision, because each option also rejects some real quotes:

1. **Minimum length.** Should Text require a minimum number of letters or digits? That would reject one-character quotes such as `"仁"`. A minimum for Author would reject `"Q"` or `"孔子"`.
2. **Unknown authors.** Should unknown authors be stored as a fixed value such as `"Anonymous"`, or should Author be optional?
3. **Duplicates.** Should the same author and text be allowed twice? Enforcing this needs the database (a check in the repository or a unique index).
4. **Placeholder content** (`"test"`, `"asdf"`). Blocklists have false positives and are easy to bypass. Moderation may work better.
5. **Collections referencing deleted quotes.** Should those items be hidden, removed, or kept?

## Day 4 — Structured Logging and OpenTelemetry Tracing

### Overview

The Quotes API uses Serilog for structured logging and OpenTelemetry for distributed tracing. Jaeger is used to visualize traces and inspect nested spans.

### OpenTelemetry Configuration

The application uses:

- `OpenTelemetry.Extensions.Hosting`
- `OpenTelemetry.Instrumentation.AspNetCore`
- `OpenTelemetry.Instrumentation.EntityFrameworkCore`
- `OpenTelemetry.Instrumentation.Http`
- `OpenTelemetry.Exporter.OpenTelemetryProtocol`

Tracing configuration:

```csharp
builder.Services.AddOpenTelemetry()
    .ConfigureResource(resource =>
        resource.AddService("QuotesApi"))
    .WithTracing(tracing => tracing
        .AddAspNetCoreInstrumentation()
        .AddEntityFrameworkCoreInstrumentation()
        .AddHttpClientInstrumentation()
        .AddSource("QuotesApi")
        .AddOtlpExporter(options =>
        {
            options.Endpoint = new Uri("http://localhost:4317");
        }));
```

### Jaeger Setup

Start Jaeger using Docker:

```powershell
docker run -d --name jaeger `
  -p 16686:16686 `
  -p 4317:4317 `
  -p 4318:4318 `
  jaegertracing/all-in-one:latest
```

Jaeger dashboard:

http://localhost:16686

OTLP gRPC endpoint:

`http://localhost:4317`

### Automatic Instrumentation

The application captures:

- ASP.NET Core incoming HTTP requests.
- Entity Framework Core database queries.
- Outbound HttpClient requests.

### Custom ActivitySource

A custom ActivitySource named `QuotesApi` is used to capture the quote pagination operation.

```csharp
using var activity =
    ActivitySource.StartActivity("quotes.fetch-page");

activity?.SetTag("quotes.page", currentPage);
activity?.SetTag("quotes.page_size", pageSize);
```

Additional tags capture the total and returned quote counts.

### HTTP Tracing Diagnostic Endpoints

- `GET /health` — Returns the local service health status.
- `GET /api/diagnostics/http-trace` — Makes an outbound HTTP request to the local health endpoint to demonstrate HttpClient instrumentation and distributed trace propagation.

### Serilog and Trace Correlation

Serilog enriches request logs with the OpenTelemetry TraceId.

This allows developers to correlate application logs with distributed traces in Jaeger.

### Verification

The following scenarios were tested:

1. GET `/api/quotes` to verify ASP.NET Core and EF Core spans.
2. GET `/api/diagnostics/http-trace` to verify outbound HTTP instrumentation.
3. Custom quote pagination activity visible in Jaeger.
4. TraceId consistency across request and application logs.
5. Docker-based Jaeger trace visualization.

### Running the Project

Start the API:

```powershell
dotnet run --project .\Day_3\QuotesApi\QuotesApi.csproj
```

Generate quote traces:

```powershell
Invoke-RestMethod http://localhost:5029/api/quotes
```

Generate outbound HTTP traces:

```powershell
Invoke-RestMethod http://localhost:5029/api/diagnostics/http-trace
```

Open Jaeger at http://localhost:16686 to inspect the traces.

## Day 4 � OpenTelemetry Distributed Tracing


The API uses OpenTelemetry to collect distributed traces and exports them to a local Jaeger instance using the OTLP protocol.

### Instrumentation

- ASP.NET Core request tracing.
- Entity Framework Core database query tracing.
- HttpClient outbound request tracing.
- Custom activities through the QuotesApi ActivitySource.
- OTLP trace export to Jaeger at http://localhost:4317.


### Start Jaeger with Docker

Run Jaeger using Docker:

    docker run -d --name jaeger -p 16686:16686 -p 4317:4317 -p 4318:4318 jaegertracing/all-in-one:latest

Open the Jaeger dashboard at http://localhost:16686.


### Run the API

From the repository root, run:

    dotnet run --project Day_3/QuotesApi/QuotesApi.csproj --launch-profile http

The API listens at http://localhost:5029.

### Verify distributed tracing

Generate ASP.NET Core and EF Core spans:

    Invoke-RestMethod http://localhost:5029/api/quotes

Generate outbound HTTP client and server spans:

    Invoke-RestMethod http://localhost:5029/api/diagnostics/http-trace


### Custom Activity

The QuotesApi ActivitySource creates a custom quotes.fetch-page activity for quote pagination and records pagination details as span tags.

### Trace and log correlation

Serilog logs include the current OpenTelemetry TraceId. This allows application logs to be correlated with the corresponding distributed trace in Jaeger.

### Verify in Jaeger

Select the QuotesApi service in Jaeger and inspect traces for ASP.NET Core request spans, nested EF Core query spans, outbound HTTP client spans, the /health server span, and the custom quote pagination activity.


### Custom Activity

The QuotesApi ActivitySource creates a custom quotes.fetch-page activity for quote pagination and records pagination details as span tags.

### Trace and log correlation

Serilog logs include the current OpenTelemetry TraceId, allowing logs to be correlated with traces in Jaeger.

### Jaeger verification

Select the QuotesApi service in Jaeger. Verify ASP.NET Core request spans, nested EF Core query spans, outbound HTTP spans, the /health server span, and the custom quote pagination activity.

## Day 4 - Azure Application Insights

### Overview

The QuotesApi project integrates Azure Monitor OpenTelemetry to support exporting application telemetry to Azure Application Insights.

The existing OpenTelemetry pipeline continues exporting traces to the local Jaeger instance through OTLP. Azure Monitor is enabled when an Application Insights connection string is available.

### NuGet Packages

- Azure.Monitor.OpenTelemetry.AspNetCore
- Azure.Extensions.AspNetCore.Configuration.Secrets
- Azure.Identity

### Configuration and Key Vault

The Application Insights connection string must not be hardcoded in source code or committed configuration files.

The application supports loading the connection string from Azure Key Vault.

Configuration keys:

- KeyVault:VaultUri
- ApplicationInsights:ConnectionString

Create an Azure Key Vault secret with this name:

    ApplicationInsights--ConnectionString

The double hyphen is used by the Azure Key Vault configuration provider to represent a configuration hierarchy separator.

Set the Key Vault URI through an environment variable:

    KeyVault__VaultUri=https://<your-vault-name>.vault.azure.net/

The application uses DefaultAzureCredential to authenticate to Azure services.

For local development, the Application Insights connection string can also be supplied through the environment variable:

    APPLICATIONINSIGHTS_CONNECTION_STRING

When no connection string is configured, Azure Monitor export remains disabled and the local API can continue running with Jaeger.

### Azure Monitor OpenTelemetry

The application uses:

    builder.Services.AddOpenTelemetry()
        .ConfigureResource(resource =>
            resource.AddService("QuotesApi"));

Azure Monitor is attached to the existing OpenTelemetry pipeline using:

    openTelemetry.UseAzureMonitor(options =>
    {
        options.ConnectionString = appInsightsConnectionString;
        options.Credential = new DefaultAzureCredential();
    });

Existing instrumentation includes:

- ASP.NET Core requests.
- Entity Framework Core database operations.
- HttpClient outbound requests.
- Custom QuotesApi activities.

### Application Insights KQL Queries

#### 1. Find the slowest 10 POST /api/quotes requests in the last hour

    requests
    | where timestamp > ago(1h)
    | where name == "POST /api/quotes"
    | top 10 by duration desc
    | project timestamp, name, duration, resultCode, success, operation_Id, url

If the request name differs in the telemetry, inspect the values in the name column and adjust the filter.

#### 2. Average response time over five-minute intervals

    requests
    | where timestamp > ago(1h)
    | where name == "POST /api/quotes"
    | summarize AverageResponseTime = avg(duration) by bin(timestamp, 5m)
    | order by timestamp desc

#### 3. Identify requests exceeding 500 milliseconds

    requests
    | where timestamp > ago(5m)
    | where name == "POST /api/quotes"
    | where duration > 500ms
    | project timestamp, name, duration, resultCode, success, url
    | order by duration desc

### Response Time Alert

Create an alert in the Azure portal using Application Insights or Azure Monitor.

Suggested alert configuration:

- Resource: Application Insights resource.
- Signal: Request duration.
- Request filter: POST /api/quotes.
- Aggregation: Average.
- Threshold: Greater than 500 milliseconds.
- Evaluation frequency: 5 minutes.
- Lookback window: 5 minutes.
- Action group: Email notification.

The alert must be configured and tested in Azure before it can be considered active.

### Azure App Service and Identity

For deployment:

- Host the QuotesApi application in Azure App Service.
- Configure the Key Vault URI in the App Service application settings.
- Enable a managed identity for the App Service.
- Grant the managed identity permission to read secrets from Key Vault.
- Use DefaultAzureCredential for Azure authentication.
- Keep connection strings and other secrets out of source control.

### Verification

Local verification:

- Build the QuotesApi project successfully.
- Start the API without an Application Insights connection string.
- Verify the /health endpoint.
- Keep the existing Jaeger OTLP exporter configuration.

Azure verification requires an Application Insights resource, a valid connection string, Key Vault access, and an Azure deployment.


### Logs and Metrics Integration

#### Application Logs

Serilog continues writing structured logs to the console.

The Serilog configuration uses:

    writeToProviders: true

This forwards Serilog events to registered Microsoft.Extensions.Logging providers, allowing the Azure Monitor OpenTelemetry logging provider to export application logs when Azure Monitor is enabled.

Request logs include the TraceId for correlation with distributed traces.

#### Runtime Metrics

The application uses OpenTelemetry runtime instrumentation:

    builder.Services.ConfigureOpenTelemetryMeterProvider(
        (_, meterProviderBuilder) =>
            meterProviderBuilder.AddRuntimeInstrumentation());

This collects .NET runtime metrics through the configured OpenTelemetry meter provider.

#### Telemetry Summary

The application is configured for three telemetry signals:

- Traces: ASP.NET Core, EF Core, HttpClient, and custom QuotesApi activities.
- Metrics: .NET runtime instrumentation.
- Logs: Serilog events forwarded to registered logging providers.

Azure Monitor export is conditional on an available Application Insights connection string. Actual Azure ingestion of logs, metrics, and traces must be verified after configuring the Azure resource and credentials.

## Strongly Typed JWT Configuration (IOptions)

- JwtOptions defines strongly typed JWT settings.
- AuthenticationExtensions.cs binds the Jwt section using AddOptions<JwtOptions>() and validates it at startup.
- TokenService injects IOptions<JwtOptions> and reads settings through options.Value.
- Local secrets are stored using .NET User Secrets; production secrets should use environment variables or Azure Key Vault.
- Configuration precedence: environment variables, environment-specific appsettings, then appsettings.json.
- IOptionsSnapshot<T> supports scoped per-request reads; IOptionsMonitor<T> supports change notifications.

