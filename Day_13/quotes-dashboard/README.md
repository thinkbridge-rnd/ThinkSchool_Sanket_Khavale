# Quotes Dashboard

An Angular dashboard for browsing, searching, filtering, and liking quotes using the existing ThinkBridge QuotesApi backend.

This project was developed as part of **ThinkBridge Day 13 – Assignment 1**, focusing on Angular Signals, standalone components, and Zoneless change detection.

## 1. Technology Stack

| Technology | Version / Usage |
|---|---|
| Angular | 21.2.28 |
| Angular CLI | 21.2.34 |
| TypeScript | Strict typing |
| RxJS | API and asynchronous operations |
| Angular Signals | Reactive application state |
| Zoneless | Change detection |
| MSAL Angular | Microsoft Entra integration |
| Backend | ASP.NET Core QuotesApi |

The application uses standalone Angular components and does not depend on NgModules.

## 2. Implemented Features

### Quotes Dashboard
- Display quotes retrieved from the real QuotesApi backend.
- Search quotes by author or quote text on the currently loaded page.
- Filter quotes by all, most liked, or random.
- Display dashboard summary information.
- Navigate between pages using Previous and Next controls.
- Select the page size (10, 20, 50, or 100 quotes per page).
- Display loading placeholders while data is being fetched.
- Show error messages with a Retry action.
- Handle empty pages and no-search-results states.
- Allow users to like and unlike quotes when authenticated.

### Authentication
- User registration and login through the backend API.
- Access-token and refresh-token handling.
- Automatic token refresh.
- Logout and local session cleanup.
- Microsoft Entra authentication integration prepared through MSAL configuration.

### Responsive Design
- Responsive layout for desktop, tablet, and mobile viewport sizes.
- Tested at 320px, 390px, and 768px viewport widths.
- No horizontal overflow observed during the recorded viewport checks.

## 3. Angular Architecture

The application uses:

- **Standalone components:** Components are configured without NgModules.
- **Signals:** Reactive state is managed using Angular Signals.
- **Zoneless change detection:** The application uses Angular's Zoneless approach.
- **Services:** API communication and authentication logic are separated from UI components.
- **HTTP interceptors:** Authentication tokens are attached to applicable API requests.
- **Typed models:** API responses and application data use TypeScript types.

Search and filtering operate on the currently loaded page because the backend does not provide a search endpoint.

## 4. Backend API Integration

The Angular application connects to the existing backend:

**QuotesApi**

Default local backend URL:

`http://localhost:5029`

The Angular development proxy forwards `/api` requests to the backend.

### Quotes endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/quotes?page=1&size=20` | Retrieve paginated quotes |
| GET | `/api/quotes/{id}/like-status` | Retrieve like status |
| PUT | `/api/quotes/{id}/like` | Like a quote |
| DELETE | `/api/quotes/{id}/like` | Unlike a quote |

### Quotes response fields

The paginated response contains:

- `items`
- `page`
- `size`
- `totalCount`

Each quote contains:

- `id`
- `author`
- `text`
- `likeCount`
- `isLikedByCurrentUser`

The like-status endpoint returns:

- `likeCount`
- `isLikedByCurrentUser`

### Authentication endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/auth/register` | Register a user |
| POST | `/api/auth/login` | Authenticate a user |
| POST | `/api/auth/refresh` | Refresh authentication tokens |
| POST | `/api/auth/logout` | Revoke refresh token |

The registration endpoint requires the `X-Registration-Secret` header. The secret must be configured on the backend and must not be hardcoded in the Angular application.

The login response contains `access_token`, `refresh_token`, and `expires_in`.

## 5. Project Structure

```text
quotes-dashboard/
├── public/
├── src/
│   ├── app/
│   │   ├── core/
│   │   │   ├── auth/
│   │   │   ├── services/
│   │   │   └── interceptors/
│   │   ├── features/
│   │   │   └── quotes/
│   │   ├── models/
│   │   ├── app.config.ts
│   │   ├── app.routes.ts
│   │   └── app.ts
│   ├── index.html
│   ├── main.ts
│   └── styles.css
├── angular.json
├── package.json
├── proxy.conf.json
├── tsconfig.json
└── README.md
```

## 6. Prerequisites

Install the following:

- Node.js and npm
- Angular CLI 21
- .NET 10 SDK
- Access to the QuotesApi backend

## 7. Run the Application

### Step 1: Start the backend

Open a terminal:

```powershell
cd Day_3/QuotesApi
dotnet run --urls http://localhost:5029
```

Make sure the backend is running before starting Angular.

### Step 2: Install frontend dependencies

Open another terminal:

```powershell
cd Day_13/quotes-dashboard
npm install
```

### Step 3: Start Angular

```powershell
npm start
```

Open the application:

`http://localhost:4200`

## 8. Microsoft Entra Configuration

The project includes MSAL integration, but successful live Microsoft sign-in requires valid Azure application configuration.

The following backend configuration values are required:

- `Entra:TenantId`
- `Entra:ClientId`
- `Entra:Audience`

The frontend also requires the correct Microsoft application configuration, redirect URI, and API scope.

**Important:** Live Microsoft Entra authentication was not fully verified because the required Azure application values were unavailable during testing. Do not treat Microsoft sign-in as production-ready based only on the local application build.

Internal QuotesApi authentication and Microsoft Entra authentication use different token flows. Their refresh tokens and access tokens must not be interchanged.

## 9. Testing and Verification

The application was tested using automated tests and browser checks.

### Automated test results

| Result | Count |
|---|---:|
| Passed | 107 |
| Skipped | 1 |
| Failed | 0 |
| Total | 108 |

The skipped test was related to a test scenario requiring a different proxy/network setup.

Additional verification included:

- TypeScript compilation.
- Angular production build.
- Quotes API integration.
- Login and logout flows.
- Like and unlike operations.
- Loading, error, and empty UI states.
- Pagination and filtering.
- Responsive viewport checks.

### Useful commands

Run tests:

```powershell
npm test
```

Run production build:

```powershell
npm run build
```

Run development server:

```powershell
npm start
```

The production build completed successfully. An initial bundle-size budget warning remains because the bundle exceeds Angular's configured warning threshold.

## 10. Known Limitations

- Search and filtering apply only to quotes on the currently loaded page.
- Live Microsoft Entra authentication requires valid Azure configuration and was not fully verified.
- The production bundle reports a size-budget warning.
- Copy-quote and featured/inspiration quote functionality are not implemented.
- Some authentication scenarios requiring backend registration-secret configuration could not be fully verified.

## 11. Assignment Summary

This assignment demonstrates an Angular application integrated with a real ASP.NET Core API.

The main learning areas are:

- Angular standalone architecture.
- Signals-based state management.
- Zoneless change detection.
- Typed API integration.
- Authentication and HTTP interceptors.
- Loading, error, and empty states.
- Pagination, filtering, and responsive UI.
- Automated testing and browser verification.

The application was built and tested against the existing ThinkBridge QuotesApi backend.

---

## 12. Assignment 2 - Real Component from a Spec

This assignment focused on building a real quote detail component using an AI coding agent and verifying its implementation against the existing ThinkBridge QuotesApi backend.

### Quote Detail Component

- Added a quote detail modal using a native HTML dialog.
- Retrieved individual quote details using `GET /api/quotes/{id}`.
- Displayed quote ID, author, text, like count, and current user's like status.
- Used Angular Signals to manage loading, error, not-found, and ready states.
- Added a Retry action when the API request fails.
- Supported closing the modal using the close action, Escape, and backdrop interaction.

### Quote Detail State Management

- Added `QuoteDetailStore` to manage the selected quote and its API request.
- Used Angular Signals and an effect to load quote details.
- Cancelled previous HTTP requests when a different quote was selected.
- Prevented outdated responses from replacing the currently selected quote.
- Reloaded quote details when required after like operations.

### Agent Review and Correction

The coding agent initially implemented quote details as an inline panel instead of a modal popup. The requirement was clarified, and the implementation was corrected to use a native HTML dialog.

### Bug Found and Fixed

During code review, a null-response handling bug was identified in `QuoteDetailStore`.

When the API returned HTTP 200 with a null response body, the store treated it as a successful response. The quote remained null, and the computed status continued returning `loading`. As a result, the detail modal remained stuck in the loading state.

The success handler was updated to check for a null response. It now sets an error message and stops loading instead of treating the response as valid quote data.

A regression test was added to `quote-detail.store.spec.ts` to verify this scenario. The test initially failed because the status remained `loading`. After the fix, the test passed.

### Assignment 2 Verification

The following scenarios were verified:

- Loading state using Slow 3G throttling.
- API error state and Retry action while offline.
- Empty selection and modal closing.
- Race condition where the first request was cancelled and the second request returned the selected quote.
- Null API response handling through a regression test.
- Quote detail component and store unit tests.

### Final Automated Test Results

| Result | Count |
|---|---:|
| Test files passed | 19 |
| Tests passed | 103 |
| Tests skipped | 27 |
| Tests failed | 0 |
| Total tests | 130 |

### Build Verification

The Angular production build completed successfully.

An initial bundle-size warning remains because the initial bundle size of 603.26 kB exceeds the configured 500 kB budget by 103.26 kB.

### Assignment 2 Learning Outcomes

- Working with an AI coding agent using a component specification.
- Reviewing generated code and correcting an incorrect implementation assumption.
- Managing component state with Angular Signals.
- Handling HTTP loading, error, and not-found states.
- Preventing race conditions through HTTP request cancellation.
- Identifying and fixing an API null-response bug.
- Writing regression tests to verify bug fixes.

### Week-1 API Contract Dependency

The quote detail component depends on the existing API contract:

- Endpoint: `GET /api/quotes/{id}`
- Response fields: `id`, `author`, `text`, `likeCount`, and `isLikedByCurrentUser`.

If the API endpoint changes, the request in `QuotesApiService` must be updated. If the response field names or data types change, the `QuoteResponse` model, store, component bindings, and related tests may also need updates.

If the backend no longer returns the expected fields, the UI may display missing or incorrect quote details. The current TypeScript response type does not validate the actual JSON response at runtime.

---

## 13. Assignment 3 - Angular Signal Forms (Preview API)

This assignment focused on converting the existing Create Quote form from Angular Reactive Forms to the Angular Signal Forms preview API.

### Signal Forms Implementation

- Replaced Reactive Forms with Angular Signal Forms.
- Used a model signal to manage the form data.
- Connected the form fields using the `formField` directive.
- Used Signal Forms validation APIs for field validation and error handling.
- Preserved the existing Create Quote UI and submission workflow.
- Continued using the existing `QuotesApiService`.

### API Integration

The form submits data to the existing Week-1 API:

- Method: `POST`
- Endpoint: `/api/quotes`
- Request fields: `author`, `text`

No backend changes were made.

### Validation

- Author: required, maximum 200 characters, existing author validation, and at least 3 English letters.
- Quote text: required, maximum 1000 characters, and at least 3 English letters.
- The minimum three-English-letter rule is an additional frontend validation rule.
- Existing API-aligned validation behavior is preserved.

### Submission and Error Handling

- Prevented duplicate submissions.
- Disabled form submission while the request is in progress.
- Preserved loading spinner and submission messages.
- Displayed validation and server-side errors.
- Reset the form after successful submission.
- Preserved entered values when submission fails.

### Agent Review and Correction

During manual verification, a validation issue was identified: quote text containing digits and special characters without enough alphabetic letters could pass validation.

The validation logic was corrected to require at least three English alphabetic letters in both the author and quote text fields. Regression tests were added for these cases.

### Testing and Verification

- Added Signal Forms validation tests.
- Added component tests for valid and invalid submissions.
- Verified form state and error handling.
- Verified successful form reset and failed submission behavior.
- Ran the frontend automated tests and production build.

### Reactive Forms vs Signal Forms

- **Reactive Forms:** Uses form groups and form controls to manage form state and validation.
- **Signal Forms:** Uses signals and a model-based approach, making reactive form state and field values more directly connected.
- Signal Forms provides a simpler model-driven approach in this implementation.
- Signal Forms is still a preview API, so its API and developer experience may change.

### Learning Outcomes

- Working with Angular Signal Forms.
- Converting an existing Reactive Form without changing the backend API.
- Implementing custom validation rules.
- Testing form state, submission, and error handling.
- Reviewing AI-generated code and correcting a validation assumption.

---

## 14. Day 18 - Asynchronous Collection CSV Export

Signed-in users can open `/collections`, create a collection, add and remove quotes, and export it as a CSV file in the background.

### How it works

- The export request answers `202` with a job id. The page then asks for the status one second after each answer, so requests never overlap.
- The page shows Pending, Processing, Completed or Failed, and offers the download when the file is ready.
- Leaving the page stops the polling. Coming back or reloading continues the same job and never starts a second one.
- After two minutes, or when the server cannot be reached, "Check again" asks about the same job.
- One lock is shared by creating, adding, removing and exporting, so the collection cannot change during an export.

### Main files

- `features/collections/state/collection.store.ts`: the current collection.
- `features/collections/state/collection-export.store.ts`: export, polling and download.
- `features/collections/state/collection-operation-lock.ts`: the shared lock.
- `features/collections/state/collection-snapshot.storage.ts`: the saved collection of each user.

### Saved data

The API cannot list or return collections, so the last server answer is kept in `sessionStorage`, under the user id from the token's `sub` claim. Signing out deletes it. An expired session hides it until the same user logs in again in that tab. The user id only keeps local data apart; the backend decides what each user may do.

### API endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/collections` | Create a collection |
| POST | `/api/collections/{id}/items` | Add a quote |
| DELETE | `/api/collections/{id}/items/{quoteId}` | Remove a quote |
| POST | `/api/collections/{id}/exports` | Request an export |
| GET | `/api/jobs/{jobId}` | Export status |
| GET | `/api/jobs/{jobId}/download` | Download the CSV |

### Automated tests

| Result | Frontend | Backend |
|---|---:|---:|
| Passed | 505 | 137 |
| Failed | 0 | 0 |
| Skipped | 61 | 0 |

All 49 frontend test files passed, and the production build succeeds. The skipped frontend tests are existing tests that need a running backend, test credentials or a special proxy configuration.

### Browser verification

Tested manually in a browser against the local API:

- Created a collection and added quotes to it.
- Requested an export, which went from Pending to Completed.
- Downloaded the CSV, opened it in Excel, and checked its columns and content.
- A cancelled status request in the browser did not cancel the export; it continued in the background.

Not every scenario was tested in a browser. For example, continuing an export after a page refresh is covered by automated tests only.

### Known limitations

- **Not working in production yet:** the BFF proxy (`Day_13/quotes-bff`) must first allow the collection and job endpoints. Until then, these requests get 404 on the deployed site.
- **API restart:** export jobs and generated files are stored in the API's memory, so a restart loses them. The collection itself is not affected, and the page offers a new export.
- **Reopening:** collections cannot be listed, or reopened after signing out, closing the tab or starting a new collection.
- **Starting a new collection:** this abandons the saved local copy of the previous one. It does not cancel an export job that is already running on the backend.
- **Microsoft accounts:** not supported, because the backend requires a numeric user id.
