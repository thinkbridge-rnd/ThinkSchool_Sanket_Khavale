import { HttpContextToken } from '@angular/common/http';

/**
 * Marks a request that must never get an `Authorization` header and must never
 * trigger a token refresh: the auth endpoints themselves (login, register,
 * refresh, logout). Set by AuthApiService, read by authInterceptor.
 */
export const SKIP_AUTH = new HttpContextToken<boolean>(() => false);
