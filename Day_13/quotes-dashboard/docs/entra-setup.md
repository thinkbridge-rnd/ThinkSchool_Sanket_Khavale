# Microsoft Entra sign-in: setup

**Status: not configured.** The app ships with placeholders, so the "Sign in with Microsoft" button is disabled and the login page lists the missing settings. Real Microsoft sign-in has **not** been tested yet. It needs the values below.

## Deferred (PENDING, to be done in a later task)

Microsoft Entra login was deferred after the Phase 6 review. None of the following is done:
- **Azure configuration:** no SPA app registration, and none of the four values below has been supplied.
- **Real-browser verification:** no real Microsoft popup, token or sign-out has been run. Every Entra test so far uses an MSAL test double.
- **MSAL Angular version:** 6.4.1 is installed, but its README lists v6 for Angular 22 only. For Angular 21 the supported line is MSAL Angular v5 (5.3.1 needs `@azure/msal-browser ^5.16.0`, so 5.32.0 would stay).
- **Popup fixes from the review:**
  - A token popup that finishes after "Sign out of Microsoft" can sign the user back in.
  - `reconnect()` runs a silent request before opening the popup, so browsers may block the popup.
- **Bundle size:** MSAL adds about 311 kB raw to the initial bundle even when it is not configured. This is the source of the 500 kB budget warning.

With placeholders, MSAL is never created, so none of this affects email/password sign-in.

There are no secrets in this setup. A browser app is a *public client*: it signs in with Authorization Code + PKCE and has no client secret. Do not add one.

## Where the values go

`src/app/core/auth/entra/entra.config.ts`, in `ENTRA_CONFIG_VALUES`:

| Setting | Placeholder now | What to put there |
| --- | --- | --- |
| `tenantId` | `ENTRA_TENANT_ID_PLACEHOLDER` | Directory (tenant) ID. It **must be the same tenant the API trusts**, which is the backend's `Entra:TenantId` in `Day_3/QuotesApi/appsettings.json`. |
| `spaClientId` | `ENTRA_SPA_CLIENT_ID_PLACEHOLDER` | Application (client) ID of a **new SPA app registration** (see below). It is **not** the API's client ID (`Entra:ClientId` / `Entra:Audience`). |
| `apiScopes` | `['ENTRA_API_SCOPE_PLACEHOLDER']` | The delegated scope exposed by the **API** app registration: `<Application ID URI>/<scope name>`. The backend README names the scope `access_as_user`. Copy the full value from the API registration's *Expose an API* page; don't assume the Application ID URI is `api://<id>`. |
| `redirectUri` | `ENTRA_REDIRECT_URI_PLACEHOLDER` | `<app origin>/auth/redirect`. For `ng serve` on its default port that is `http://localhost:4200/auth/redirect`. The same URL must be registered on the SPA registration. |

The app checks these values when it starts (`entraConfigProblems`). If any is missing or malformed, MSAL is not created and nothing contacts Microsoft. The check rejects:
- an ID that is not a GUID;
- a scope that contains the SPA's own client ID (a token for the SPA would never be accepted by the API);
- a redirect URI whose path is not `/auth/redirect`.

## What must exist in Azure

### 1. SPA app registration (does not exist yet)
- **Platform:** *Single-page application*. Not *Web*: SPA turns on PKCE and CORS for the token endpoint.
- **Redirect URI:** `<app origin>/auth/redirect` (exactly the value of `redirectUri`). The app also uses this URI as the post-logout redirect URI for the logout popup.
- **Supported account types:** single tenant, in the API's tenant. The app's authority is `https://login.microsoftonline.com/<tenantId>`.
- **API permissions:** add the API's delegated scope (e.g. `access_as_user`). Grant admin consent if the tenant requires it.
- **No client secret or certificate.**

### 2. API app registration (exists; the backend already uses it)
- **Expose an API:** a delegated scope (README: `access_as_user`). Optionally pre-authorize the SPA's client ID so users get no consent prompt.
- **Access token version 2:** set `requestedAccessTokenVersion` (shown as `accessTokenAcceptedVersion` in older manifests) to `2`. This is required because the backend only routes a token to Entra validation when its issuer starts with `https://login.microsoftonline.com/<tenant>/v2.0`. It then requires `iss` to equal that value and `aud` to equal `Entra:Audience`. A v1 token (`iss` = `https://sts.windows.net/...`) would be treated as an internal token and rejected with 401.

## Why `/auth/redirect` is special

MSAL Browser v5 finishes a popup sign-in like this:
1. Microsoft redirects the popup to the redirect URI.
2. That page posts the result back to the main window (BroadcastChannel).
3. The main window closes the popup.

`src/main.ts` therefore checks the path. On `/auth/redirect` it only runs `broadcastResponseToMainFrame()` from `@azure/msal-browser/redirect-bridge` and does **not** start the Angular app. If the redirect URI pointed anywhere else, the popup would load the full app and the sign-in would time out. The app then shows: "The Microsoft sign-in window did not respond. Check that the redirect URI points to /auth/redirect."

## Known backend limitations (not changed; the backend is out of scope)

- **Like / unlike / like-status:** these endpoints read the `sub` claim as an integer user ID. An Entra `sub` is not an integer, so a valid Entra token gets **403** there. This will matter in Phase 7.
- **Create / edit quotes:** these use the `can-edit-quotes` policy, which needs `quotes.write` in `scope`/`scp`. An Entra token with only `access_as_user` does not have it. The dashboard does not use these endpoints.
- **CORS:** the backend has no CORS setup. In development the app reaches it through the `ng serve` proxy (`proxy.conf.json`), so this is not a problem locally.

## Checklist once the values are in (all PENDING)

- [ ] Login page shows an enabled "Sign in with Microsoft" button (the missing-settings list is gone).
- [ ] Clicking it opens a Microsoft popup. After sign-in, the popup closes and the page shows "Signed in with Microsoft as …".
- [ ] DevTools → Network: API calls carry `Authorization: Bearer …`. No request goes to `/api/auth/refresh`.
- [ ] `GET /api/quotes` returns 200 with the Entra token.
- [ ] A decoded access token (decode locally, never paste it into a website) has `iss` = `https://login.microsoftonline.com/<tenant>/v2.0` and `aud` = the API's client ID.
- [ ] A like action returns 403 (the known backend limitation above).
- [ ] "Sign out of Microsoft" opens the logout popup, which closes itself. The page returns to the login form.
- [ ] Cancelling the popup shows "Microsoft sign-in was cancelled." and leaves you signed out.

## Storage and logging

- MSAL keeps its tokens, including Microsoft's refresh token, in **sessionStorage**. This is the same choice as the internal refresh token: per tab, and cleared when the tab closes. Any script running on this origin can read it, so an XSS bug could steal it. This is **not** HttpOnly-cookie protection.
- MSAL logging is set to warnings only, with `piiLoggingEnabled: false`. The app never logs tokens. Error messages show only MSAL's short error code (e.g. `invalid_client`), never MSAL's message text.
