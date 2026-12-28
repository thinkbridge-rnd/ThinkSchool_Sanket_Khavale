/**
 * Production values. Nothing here is a secret: every value ships to the browser.
 *
 * apiBaseUrl is the origin of the Azure Function (Day_13/quotes-bff) that forwards
 * /api calls to the Quotes API.
 */
export const environment = {
  apiBaseUrl: 'https://func-quotes-bff.azurewebsites.net',
};
