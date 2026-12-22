import { Injectable } from '@angular/core';

const STORAGE_KEY = 'quotes-explorer.refresh-token';

/**
 * Keeps the internal refresh token in sessionStorage.
 *
 * Why sessionStorage (agreed in Phase 1):
 *  - It survives a page reload, so the user is not logged out on F5.
 *  - It is scoped to one tab and cleared when the tab closes.
 *
 * Security limit (do not overstate it): any script running on this origin,
 * including injected XSS, can read sessionStorage. This is NOT equivalent to an
 * HttpOnly cookie; the backend returns tokens in JSON, so a cookie-based design
 * is not available without backend changes. The access token is never stored
 * here; it lives only in memory (AuthService).
 *
 * Storage access is wrapped because browsers can throw (privacy modes, quota).
 * If storage is unavailable the session simply ends on reload.
 */
@Injectable({ providedIn: 'root' })
export class RefreshTokenStorage {
  read(): string | null {
    try {
      return sessionStorage.getItem(STORAGE_KEY);
    } catch {
      return null;
    }
  }

  write(refreshToken: string): void {
    try {
      sessionStorage.setItem(STORAGE_KEY, refreshToken);
    } catch {
      // Storage unavailable: keep the in-memory session only.
    }
  }

  clear(): void {
    try {
      sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      // Nothing stored if storage is unavailable.
    }
  }
}
