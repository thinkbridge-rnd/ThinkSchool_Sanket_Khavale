# Quotes BFF

A small Azure Function between the deployed Angular app and the Quotes API. It is a strict allowlisted proxy, not a general one: every upstream request is rebuilt from validated parts.

```
Browser ── files ──> Azure Static Web Apps
   └────── /api/* ─> this Function ──> Quotes API
```

## Which identity is used

| Request | Sent to the API as |
| --- | --- |
| `GET /api/quotes` without `Authorization` | This Function's Managed Identity, to `GET /api/service/quotes` |
| `GET /api/quotes` with `Authorization` | The signed-in user |
| `GET /api/quotes/{id}`, `POST /api/quotes`, like, unlike, like-status | The signed-in user, or nobody |
| `POST /api/auth/login`, `register`, `refresh`, `logout` | Nobody; a bearer token is dropped |

A malformed user token gets 401. It never falls back to the Managed Identity.

## What is refused

- **Routes and methods:** anything not in `ProxyRoute.cs` gets 404 or 405.
- **Query:** only `page` (1 or more) and `size` (1 to 100), once each, on the list. Otherwise 400.
- **Body:** JSON only (415), 16 KB at most, and none on GET, PUT or DELETE (413). Received bytes are counted.
- **Request headers:** only `Authorization`, and `X-Registration-Secret` on register. The rest are dropped.
- **Response headers:** only `Content-Type` and `Retry-After` come back. Every answer is `no-store`.

## Failures

| Case | Answer |
| --- | --- |
| No Managed Identity token | 503, with no fallback |
| The API refuses the Managed Identity (401 or 403) | 502, so visitors are not asked to log in |
| The API is unreachable, or redirects | 502 |
| No answer within 60 s | 504 |
| The API answers a user with an error | Passed through unchanged |

## Settings (none is a secret)

- `Quotes__ApiBaseUrl`: the API's https origin, without a path
- `Quotes__ApiScope`: `api://<api-client-id>/.default`
- `Quotes__ManagedIdentityClientId`: client ID of the user-assigned identity

The app does not start when one is missing or unsafe. CORS is set on the Function App, not in code.

## Test

```
dotnet test QuotesBff.Tests
```

Managed Identity exists only in Azure, so on your own computer the anonymous list answers 503.
