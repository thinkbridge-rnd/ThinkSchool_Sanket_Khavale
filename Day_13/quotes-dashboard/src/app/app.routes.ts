import { Routes } from '@angular/router';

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
  { path: '**', redirectTo: '' },
];
