# Quotes API (Day 3)

A .NET 10 Quotes API with SQLite storage. It supports:

- **Quotes** under `/api/quotes`: paged reads (public), create/update/delete (require a bearer token).
- **Collections** under `/api/collections`: create collections and add or remove quote IDs (require the `quotes.write` scope).
- **Auth** under `/api/auth`: login, refresh-token rotation, and logout for the API's own JWTs.

Bearer tokens can come from either the API's own login or a Microsoft Entra ID (Azure AD) tenant. The API accepts both (see [Authentication](#authentication)).

## Requirements

- .NET 10 SDK

## Run

From the repository root:

```sh
dotnet run --project Day_3/QuotesApi/QuotesApi.csproj --launch-profile http
```

The API listens on `http://localhost:5029`. The app uses SQLite (`Data Source=quotes.db`, set in `appsettings.json`) and applies EF Core migrations at startup. OpenAPI is available at /openapi/v1.json in both Development and Production.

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

`POST`, `PUT`, and `DELETE` on `/api/quotes` require a bearer token with the `quotes.write` scope. Collection write endpoints require the same scope. `GET` on quotes is public.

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
| POST | `/api/quotes` | Bearer + `quotes.write` | `201 Created`, or `400` for domain validation errors. |
| PUT | `/api/quotes/{id}` | Bearer + `quotes.write` | Updates the author. `204`, `404`, `400`, or `403`. Text cannot be changed. |
| DELETE | `/api/quotes/{id}` | Bearer + `quotes.write` | Soft-deletes only your own quote. `204`, `404`, or `403`. |
| POST | `/api/collections` | Bearer + `quotes.write` | Creates a collection. `201 Created` or `403`. |
| POST | `/api/collections/{id}/items` | Bearer + `quotes.write` | Adds a quote ID to a collection. `200`, `404`, or `403`. |
| DELETE | `/api/collections/{id}/items/{quoteId}` | Bearer + `quotes.write` | Removes a quote ID. `204`, `404`, or `403`. |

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

## Authorization

Write authorization is enforced by two ASP.NET Core policies:

- `can-edit-quotes` checks the `scope` claim (API-issued tokens) or `scp` claim (Entra tokens) for the `quotes.write` scope.
- `can-delete-own-quote` checks that the JWT `sub` claim identifies the quote owner through `Quote.OwnerId`.

The API has different status codes for authentication and authorization failures:

- `401 Unauthorized`: missing or invalid bearer token.
- `403 Forbidden`: valid token, but no `quotes.write` scope or no ownership of the target quote.

API-issued login tokens include the `quotes.write` scope automatically. Entra tokens must request or receive the `access_as_user` delegated scope in a form that exposes `quotes.write`, depending on the app registration configuration.

## Tests

```sh
dotnet test Day_3/QuotesApi.Tests/QuotesApi.Tests.csproj
```

The tests cover login, refresh-token rotation and reuse detection, logout, quote endpoint authentication and authorization, collection behavior, and resource-owner deletion rules.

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

## Day 4 - OpenTelemetry Distributed Tracing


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

#### Local Development Using User Secrets

For local development, configure the Application Insights connection string
using .NET User Secrets:

```powershell
dotnet user-secrets set "ApplicationInsights:ConnectionString" "<your-connection-string>" --project Day_3/QuotesApi/QuotesApi.csproj
```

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
## Continuous Integration

GitHub Actions runs the Build, Test and Coverage workflow for pull
requests targeting `day-1-ai-assisted-work`.

The workflow:
- Sets up .NET 10.
- Builds the QuotesApi project in Release configuration.
- Runs unit tests with code coverage collection.
- Runs API tests with code coverage collection.
- Runs integration tests using Testcontainers and Docker.

All test projects were successfully executed locally.


## Day 5 - Diagnose a Slow Endpoint Using Traces

### Objective

Investigate a slow API endpoint using distributed tracing, identify the performance bottleneck, and compare before-and-after traces.

### Endpoint Under Investigation

GET /api/quotes

The endpoint retrieves a paginated list of quotes using the quote repository.

### Experiment: Introduce an Artificial Delay

A temporary blocking delay was introduced immediately before the repository query:

    Thread.Sleep(1500);

This intentionally blocked the executing thread for 1.5 seconds to simulate a slow operation.

### Trace Analysis

OpenTelemetry exported the traces to Jaeger.

The custom quotes.fetch-page activity helped identify the slow application operation. The database spans were comparatively short, indicating that the database was not the primary bottleneck.

### Before-and-After Results

| Scenario | Observed request duration |
| --- | ---: |
| Before introducing the delay | 89.44 ms |
| With artificial delay | 1.61 seconds |
| After removing the delay | 94.75 ms |

These are observed durations from selected Jaeger traces. Actual request durations can vary between executions.

### Diagnosis

The quotes.fetch-page operation took approximately 1.6 seconds when the artificial delay was present. The database spans took 14.41 ms and 18.63 ms in the inspected trace. This indicated that the intentional blocking delay, rather than database execution, was responsible for most of the additional latency.

### Fix

Removed the temporary Thread.Sleep(1500) statement.

The endpoint returned to approximately its baseline response time. The artificial delay was used only for diagnosis and is not part of the final application implementation.

### Application Insights KQL

The following query can help investigate slow requests to the quotes endpoint:

    requests
    | where timestamp > ago(1h)
    | where url has "/api/quotes"
    | where duration > 1500ms
    | project timestamp, name, duration, resultCode, success, operation_Id, url
    | order by duration desc

This query identifies requests taking longer than 1.5 seconds. It requires request telemetry to be available in Application Insights.

### Key Learnings

- Distributed tracing helps identify slow operations within a request.
- Custom activities provide visibility into application-level operations.
- EF Core instrumentation helps distinguish database latency from application execution time.
- Before-and-after trace comparison helps verify performance fixes.

Day 5 — Container Image from .NET Publish (No Dockerfile)

Objective

Generate a runnable Linux container image for QuotesApi using the built-in .NET 10 container publishing support, without writing a Dockerfile.

Container Configuration

The following properties are configured in Day_3/QuotesApi/QuotesApi.csproj:

<ContainerRepository>quotes-api</ContainerRepository>
<ContainerImageTag>0.1.0</ContainerImageTag>
<ContainerBaseImage>mcr.microsoft.com/dotnet/aspnet:10.0-alpine</ContainerBaseImage>

ContainerRepository defines the container image repository name.

ContainerImageTag defines the image version.

ContainerBaseImage selects the .NET 10 ASP.NET runtime Alpine image.

Build the Container Image

From the repository root, run:

dotnet publish .\Day_3\QuotesApi\QuotesApi.csproj -c Release -r linux-musl-x64 /t:PublishContainer

The linux-musl-x64 runtime identifier is used to match the Alpine Linux base image.

The publish operation generates the container image and makes it available in the local Docker daemon.

Image name:

quotes-api:0.1.0

Run the Container

The application uses SQLite. The container uses /tmp/quotes.db as a writable database path.

The API also requires a JWT signing key. Pass it through the Jwt__Key environment variable. Never commit the actual key to source control.

Example PowerShell command (replace the placeholder with a securely supplied key):

docker run -d --name quotes-api-container -p 8080:8080 `
  -e "ConnectionStrings__Quotes=Data Source=/tmp/quotes.db" `
  -e "Jwt__Key=<JWT signing key supplied securely>" `
  quotes-api:0.1.0

Verify the Container

Check the running container:

docker ps

Check the health endpoint:

curl.exe http://localhost:8080/health

Successful health response:

{
  "status": "Healthy",
  "service": "QuotesApi"
}

The successful response confirms that the QuotesApi application started inside the container and its health endpoint is reachable.

Issues Identified and Resolved

Alpine Linux compatibility: The initial linux-x64 build caused a SQLite native library loading error. Publishing with linux-musl-x64 resolved the runtime compatibility issue.

SQLite database path: SQLite could not open the default database path in the container. Setting the connection string to /tmp/quotes.db provided a writable location.

JWT configuration: The container did not automatically receive the host machine's .NET User Secrets. Passing Jwt__Key as an environment variable supplied the required configuration.

Day 5 — Azure Container Apps Fundamentals

Objective

Create an Azure Resource Group and Container Apps Environment using Azure CLI.

1. Create Resource Group

az group create --name thinkschool-rg --location centralindia

2. Create Container Apps Environment

az containerapp env create `
  --name thinkschool-env `
  --resource-group thinkschool-rg `
  --location centralindia

3. Verify Environment

az containerapp env show `
  --name thinkschool-env `
  --resource-group thinkschool-rg `
  --output json

4. Verification Results

Property

Result

Resource Group

thinkschool-rg

Environment

thinkschool-env

Location

Central India

Environment Mode

WorkloadProfiles

Workload Profile

Consumption

Provisioning State

Succeeded

5. Important CLI Flags

--ingress external: Allows external traffic.

--target-port: Specifies the container application port.

--scale-rule: Configures application scaling rules.

## HTTP Resilience with Polly

The API uses `Microsoft.Extensions.Http.Resilience` to make outbound HTTP requests more reliable.

A named HttpClient (`quotes-api`) is registered with the following resilience pipeline, from outermost to innermost:

1. **Bulkhead:** At most 20 concurrent requests, with no queue. Excess requests fail immediately and do not count as circuit breaker failures.
2. **Circuit breaker:** Opens for 30 seconds when the failure ratio reaches 50% over a 60-second sampling window, with a minimum throughput of 4 requests. It is outside retry, so a request and all its retries count once.
3. **Overall timeout:** 10 seconds for all attempts and delays together.
4. **Retry:** Up to 3 retries with exponential backoff (starting at about 500 ms) and jitter. Unsafe methods (POST, PUT, PATCH, DELETE and CONNECT) are never retried.
5. **Attempt timeout:** 2 seconds for each attempt.

Retry and the circuit breaker share one definition of a transient failure: HTTP 408, 429 and 5xx responses, `HttpRequestException`, and timeouts from this pipeline.

Each authority (scheme, host and port) has its own pipeline, so a failing dependency cannot open the circuit for another one.

**Logging:** retries (Warning), rejected requests (Warning), and circuit transitions to Open (Error), Half-Open (Warning) and Closed (Information).

The resilient client is also used for Microsoft Entra ID metadata requests.

### Verify HTTP resilience

Run the resilience tests (Docker is not required):

```sh
dotnet test Day_3/QuotesApi.Tests/QuotesApi.Tests.csproj --filter "FullyQualifiedName~HttpResilienceTests"
```

`HttpResilienceTests` uses a fake `HttpMessageHandler` and a fake clock to verify retries, circuit opening and recovery, timeouts, the bulkhead, and isolation between authorities.


## Day 5 - Azure Container Apps Deployment

### Deployment Details

The QuotesApi application was containerized using Docker and deployed to Azure Container Apps.

| Property | Value |
|---|---|
| Azure Resource Group | `rg-quotes-api-reuse-centralindia` |
| Container App | `quotes-api-day5` |
| Azure Region | Central India |
| Container Apps Environment | `thinkschool-env` |
| Azure Container Registry | `crgiixw34ui3ui2.azurecr.io` |
| Image | `quotes-api:day5-root` |
| Target Port | `8080` |
| Minimum Replicas | `1` |
| Maximum Replicas | `10` |

### Live Deployment

Application URL:

https://quotes-api-day5.delightfulsea-a9d12f3f.centralindia.azurecontainerapps.io

Available endpoints:

- `/` - Application welcome message.
- `/health` - Health status.
- `/openapi/v1.json` - OpenAPI specification.

### Docker Build and Push

Build the image using `docker build -t quotes-api:day5 .`

Tag the image using `docker tag quotes-api:day5 crgiixw34ui3ui2.azurecr.io/quotes-api:day5-root`

Push the image using `docker push crgiixw34ui3ui2.azurecr.io/quotes-api:day5-root`

### Azure Deployment Verification

The image was deployed using Azure CLI to the existing Azure Container App.

The following endpoints returned HTTP 200 during verification:

- Application root `/`
- Health endpoint `/health`
- OpenAPI specification `/openapi/v1.json`

Expected health response:

    {"status":"Healthy","service":"QuotesApi"}

### Azure Developer CLI (azd)

Azure Developer CLI configuration was prepared using `azure.yaml` and Bicep templates under the `infra` directory.

A successful `azd up` execution is still pending because of Azure subscription quota limitations. The working application deployment was completed using Docker, Azure Container Registry, and Azure CLI.
