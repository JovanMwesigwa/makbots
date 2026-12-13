/**
 * Where a provider sends the user back after connecting: the web app's
 * /api/integrations/<provider>/callback, which hands the code to this API's
 * callback route. Through the web app, like "Sign in with Google": its
 * address is the one registered with the providers, and it doesn't change
 * when the API moves. `override` (the provider's *_REDIRECT_URI) wins.
 */
export function callbackUrl(
  provider: 'google' | 'github' | 'linear',
  override: string | undefined,
): string {
  if (override) return override;
  const app = (process.env.APP_URL ?? 'http://localhost:3001').replace(
    /\/+$/,
    '',
  );
  return `${app}/api/integrations/${provider}/callback`;
}
