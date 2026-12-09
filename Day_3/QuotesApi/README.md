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
