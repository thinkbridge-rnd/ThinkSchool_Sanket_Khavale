import { Routes } from '@angular/router';

import { authGuard } from './core/auth/auth.guard';

export const routes: Routes = [
  {
    path: '',
    pathMatch: 'full',
    title: 'Quotes Explorer',
    loadComponent: () =>
      import('./features/quotes/pages/dashboard/dashboard-page').then((m) => m.DashboardPage),
  },
  {
    path: 'login',
    title: 'Log in · Quotes Explorer',
    loadComponent: () => import('./features/auth/pages/login/login-page').then((m) => m.LoginPage),
  },
  {
    path: 'register',
    title: 'Register · Quotes Explorer',
    loadComponent: () =>
      import('./features/auth/pages/register/register-page').then((m) => m.RegisterPage),
  },
  {
    path: 'quotes/:id',
    title: 'Quote details · Quotes Explorer',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/quotes/pages/quote-detail/quote-detail-page').then(
        (m) => m.QuoteDetailPage,
      ),
  },
  {
    path: 'collections',
    title: 'Collections · Quotes Explorer',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/collections/pages/collections/collections-page').then(
        (m) => m.CollectionsPage,
      ),
  },
  { path: '**', redirectTo: '' },
];
