import { t } from '@/lib/i18n';

/**
 * The outcome of a sign-in or a link with OIDC (issue #185): the backend sends the browser back
 * to /?oidc=<code>. Read once, then removed from the address so a reload does not show it again.
 */
export function takeOidcOutcome(): string | null {
  if (typeof window === 'undefined') return null;
  const url = new URL(window.location.href);
  const outcome = url.searchParams.get('oidc');
  if (outcome === null) return null;
  url.searchParams.delete('oidc');
  window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
  return outcome;
}

/** What to tell the user about an outcome; null when there is nothing to say. */
export function oidcOutcomeMessage(outcome: string, providerName: string): string | null {
  switch (outcome) {
    case 'signed-in':
      return null;
    case 'linked':
      return t('Linked to {providerName}: from now on you can also sign in with it', { providerName });
    case 'auth_oidc_not_linked':
      return t('This {providerName} account is not linked to any user: sign in with your password, then link it from your account menu', {
        providerName,
      });
    case 'auth_oidc_already_linked':
      return t('This {providerName} account is already linked to another user', { providerName });
    case 'auth_user_disabled':
      return t('This user is disabled: ask an administrator');
    case 'auth_required':
      return t('Your session has ended: sign in again, then link the account');
    case 'auth_oidc_not_configured':
      return t('Sign-in with {providerName} is not set up: ask an administrator', { providerName });
    case 'auth_oidc_state':
      return t('The sign-in took too long or was started in another browser: try again');
    case 'cross_site_request':
      return t('The link was opened from another site: start it from Wayfinderr');
    default:
      return t('{providerName} did not confirm who you are: try again or sign in with your password', { providerName });
  }
}

/** Outcomes that are good news (a toast in green). */
export const isOidcSuccess = (outcome: string) => outcome === 'signed-in' || outcome === 'linked';
