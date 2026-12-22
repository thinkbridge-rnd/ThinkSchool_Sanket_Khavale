/**
 * TypeScript shapes for the QuotesApi internal (email/password) auth endpoints.
 *
 * Source of truth (backend, not modified):
 *   Day_3/QuotesApi/Contracts/AuthContracts.cs
 *   Day_3/QuotesApi/Endpoints/AuthEndpointExtensions.cs
 *
 * Note the mixed naming, copied exactly from the backend:
 *  - request bodies are camelCase (`refreshToken`)
 *  - token responses are snake_case (`access_token`) because of [JsonPropertyName].
 */

/** POST /api/auth/register body. Also requires the `X-Registration-Secret` header. */
export interface RegisterRequest {
  email: string;
  /** Backend rule: 8..128 characters. */
  password: string;
}

/** POST /api/auth/register 201 body. No tokens: the user must log in afterwards. */
export interface RegisterResponse {
  message: string;
  email: string;
}

/** POST /api/auth/login body. */
export interface LoginRequest {
  email: string;
  password: string;
}

/** POST /api/auth/login and POST /api/auth/refresh 200 body. */
export interface TokenResponse {
  access_token: string;
  /** Single use: the backend rotates it on every refresh. */
  refresh_token: string;
  /** Access token lifetime in seconds (900 with the current backend config). */
  expires_in: number;
}

/** POST /api/auth/refresh body. */
export interface RefreshRequest {
  refreshToken: string;
}

/** POST /api/auth/logout body. The backend answers 200 with no body, even for unknown tokens. */
export interface LogoutRequest {
  refreshToken: string;
}
