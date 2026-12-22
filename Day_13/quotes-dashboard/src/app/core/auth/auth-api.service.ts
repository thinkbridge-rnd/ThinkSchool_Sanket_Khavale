import { HttpClient, HttpContext, HttpHeaders } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { SKIP_AUTH } from './auth-http-context';
import {
  LoginRequest,
  LogoutRequest,
  RefreshRequest,
  RegisterRequest,
  RegisterResponse,
  TokenResponse,
} from '../models/auth.models';

/**
 * Thin HTTP wrapper around the real /api/auth endpoints. No state, no storage.
 * Every call is marked SKIP_AUTH so the interceptor never adds a bearer token
 * to these requests or tries to refresh when they fail.
 */
@Injectable({ providedIn: 'root' })
export class AuthApiService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = '/api/auth';

  /**
   * POST /api/auth/register -> 201 { message, email }.
   * The secret is passed per call and is never stored by this app.
   */
  register(body: RegisterRequest, registrationSecret: string): Observable<RegisterResponse> {
    return this.http.post<RegisterResponse>(`${this.baseUrl}/register`, body, {
      headers: new HttpHeaders({ 'X-Registration-Secret': registrationSecret }),
      context: this.skipAuth(),
    });
  }

  /** POST /api/auth/login -> 200 TokenResponse | 401. */
  login(body: LoginRequest): Observable<TokenResponse> {
    return this.http.post<TokenResponse>(`${this.baseUrl}/login`, body, {
      context: this.skipAuth(),
    });
  }

  /** POST /api/auth/refresh -> 200 TokenResponse (rotated) | 401. Internal refresh tokens only. */
  refresh(body: RefreshRequest): Observable<TokenResponse> {
    return this.http.post<TokenResponse>(`${this.baseUrl}/refresh`, body, {
      context: this.skipAuth(),
    });
  }

  /** POST /api/auth/logout -> 200 with no body. Revokes the refresh token. */
  logout(body: LogoutRequest): Observable<unknown> {
    return this.http.post(`${this.baseUrl}/logout`, body, {
      context: this.skipAuth(),
    });
  }

  private skipAuth(): HttpContext {
    return new HttpContext().set(SKIP_AUTH, true);
  }
}
