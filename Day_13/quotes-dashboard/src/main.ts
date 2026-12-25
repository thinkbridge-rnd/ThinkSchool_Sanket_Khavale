import { mergeApplicationConfig } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';

import { App } from './app/app';
import { appConfig } from './app/app.config';
import { ENTRA_REDIRECT_PATH } from './app/core/auth/entra/entra.config';
import { loadEntraProviders } from './app/core/auth/entra/load-entra-providers';

if (window.location.pathname === ENTRA_REDIRECT_PATH) {
  // This window is a Microsoft sign-in/sign-out popup that has just returned.
  // MSAL Browser v5 needs this page to hand the response to the main window
  // (BroadcastChannel); the main window then closes the popup. The Angular app
  // is deliberately NOT started here. The bridge code is loaded only on this path.
  import('@azure/msal-browser/redirect-bridge')
    .then(({ broadcastResponseToMainFrame }) => broadcastResponseToMainFrame())
    .catch(() => {
      // No details: the URL may contain an authorization code.
      document.body.textContent = 'Microsoft sign-in could not be completed. You can close this window.';
    });
} else {
  loadEntraProviders()
    .then((providers) => bootstrapApplication(App, mergeApplicationConfig(appConfig, { providers })))
    .catch((err) => console.error(err));
}
