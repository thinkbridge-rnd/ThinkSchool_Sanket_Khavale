import { inject } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { CanActivateFn, Router } from '@angular/router';
import { filter, map, take } from 'rxjs';

import { AuthService } from './auth.service';

/**
 * Lets signed-in users through; everyone else goes to /login, with the URL they
 * asked for in `returnUrl` so LoginPage can send them back.
 *
 * The app initializer normally finishes restoring the session before the first
 * navigation. If a restore is still running, the guard waits for its result
 * instead of treating the user as signed out.
 */
export const authGuard: CanActivateFn = (_route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);

  const decide = () =>
    auth.isAuthenticated() ||
    router.createUrlTree(['/login'], { queryParams: { returnUrl: state.url } });

  if (!auth.restoring()) {
    return decide();
  }
  return toObservable(auth.restoring).pipe(
    filter((restoring) => !restoring),
    take(1),
    map(decide),
  );
};
