import * as oidc from 'openid-client';
import { getOidcSettings, OidcSettings } from './accessSettings.js';
import { OidcIdentity, openValue, sealValue } from './auth.js';
import logger from '../config/logger.js';

/**
 * Sign-in with an OIDC provider (issue #185): authorization code with PKCE, state and nonce.
 * The provider only proves who the person is: they enter as the local user their identity
 * (issuer + subject) is linked to, and the session is Wayfinderr's own (the provider's tokens
 * are not kept). Linking is the same flow started by a signed-in user.
 *
 * While the person is at the provider, what the callback checks (state, nonce, PKCE verifier,
 * the mode and, for a link, the user) waits in a short cookie signed with the session secret.
 */

export const OIDC_COOKIE = 'wayfinderr_oidc';
export const FLOW_TTL_MS = 10 * 60 * 1000;
const DISCOVERY_TTL_MS = 60 * 60 * 1000;

export type OidcMode = 'login' | 'link';

interface Flow {
  mode: OidcMode;
  uid?: string; // link: the user to link to
  state: string;
  nonce: string;
  verifier: string;
  issuer: string;
  exp: number;
}

export type OidcErrorCode = 'auth_oidc_not_configured' | 'auth_oidc_state' | 'auth_oidc_failed';

export class OidcError extends Error {
  constructor(
    message: string,
    readonly code: OidcErrorCode
  ) {
    super(message);
  }
}

// The provider's discovery document, kept an hour (and dropped when the settings change)
let cached: { key: string; at: number; config: Promise<oidc.Configuration> } | null = null;

const configFor = (settings: Pick<OidcSettings, 'issuer' | 'clientId' | 'clientSecret'>, fresh = false): Promise<oidc.Configuration> => {
  const key = JSON.stringify([settings.issuer, settings.clientId, settings.clientSecret]);
  if (!fresh && cached && cached.key === key && Date.now() - cached.at < DISCOVERY_TTL_MS) return cached.config;
  const config = oidc.discovery(
    new URL(settings.issuer),
    settings.clientId,
    undefined,
    // A confidential client sends its secret with HTTP Basic; without one, PKCE alone (public client)
    settings.clientSecret ? oidc.ClientSecretBasic(settings.clientSecret) : oidc.None(),
    {
      // A provider on plain HTTP (a LAN, the tests): allowed, HTTPS is recommended
      execute: settings.issuer.startsWith('http:') ? [oidc.allowInsecureRequests] : [],
      timeout: 10,
    }
  );
  const entry = { key, at: Date.now(), config };
  cached = entry;
  config.catch(() => {
    if (cached === entry) cached = null;
  });
  return config;
};

const requireSettings = async (): Promise<OidcSettings> => {
  const settings = await getOidcSettings();
  if (!settings) {
    throw new OidcError('Sign-in with OIDC is not set up: ask an administrator', 'auth_oidc_not_configured');
  }
  return settings;
};

const unreachable = (error: unknown): OidcError => {
  logger.warn({ err: error instanceof Error ? error.message : String(error) }, 'OIDC provider unreachable');
  return new OidcError('The OIDC provider is not reachable: sign in with your password', 'auth_oidc_failed');
};

/** Where to send the browser, and the cookie that waits for its return. */
export const beginOidc = async (mode: OidcMode, uid?: string): Promise<{ url: string; cookie: string }> => {
  const settings = await requireSettings();
  const config = await configFor(settings).catch((error) => {
    throw unreachable(error);
  });
  const verifier = oidc.randomPKCECodeVerifier();
  const flow: Flow = {
    mode,
    ...(uid ? { uid } : {}),
    state: oidc.randomState(),
    nonce: oidc.randomNonce(),
    verifier,
    issuer: settings.issuer,
    exp: Date.now() + FLOW_TTL_MS,
  };
  const url = oidc.buildAuthorizationUrl(config, {
    redirect_uri: settings.redirectUri,
    scope: settings.scopes,
    code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
    code_challenge_method: 'S256',
    state: flow.state,
    nonce: flow.nonce,
  });
  return { url: url.href, cookie: await sealValue(flow) };
};

/**
 * Checks the provider's answer (the callback URL as the browser opened it) against the
 * cookie of beginOidc, and returns who the person is at the provider.
 */
export const finishOidc = async (
  cookie: string | undefined,
  callbackUrl: URL
): Promise<{ mode: OidcMode; uid?: string; identity: OidcIdentity }> => {
  const flow = await openValue<Flow>(cookie);
  if (!flow || typeof flow.exp !== 'number' || flow.exp < Date.now()) {
    throw new OidcError('The sign-in took too long or was started in another browser: try again', 'auth_oidc_state');
  }
  const settings = await requireSettings();
  if (settings.issuer !== flow.issuer) {
    throw new OidcError('The sign-in took too long or was started in another browser: try again', 'auth_oidc_state');
  }
  // The address the provider sent the browser back to: the public one, whatever the proxies in between
  const current = new URL(settings.redirectUri);
  current.search = callbackUrl.search;
  const config = await configFor(settings).catch((error) => {
    throw unreachable(error);
  });
  let claims: oidc.IDToken | undefined;
  try {
    const tokens = await oidc.authorizationCodeGrant(config, current, {
      pkceCodeVerifier: flow.verifier,
      expectedState: flow.state,
      expectedNonce: flow.nonce,
      idTokenExpected: true,
    });
    claims = tokens.claims();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    const providerError = callbackUrl.searchParams.get('error');
    logger.warn({ reason, providerError }, 'OIDC sign-in refused');
    throw new OidcError('The OIDC provider did not confirm who you are: try again', 'auth_oidc_failed');
  }
  if (!claims?.sub) throw new OidcError('The OIDC provider did not confirm who you are: try again', 'auth_oidc_failed');
  const pick = (name: string) => (typeof claims?.[name] === 'string' && claims[name] ? (claims[name] as string) : null);
  return {
    mode: flow.mode,
    ...(flow.uid ? { uid: flow.uid } : {}),
    identity: {
      issuer: claims.iss,
      subject: claims.sub,
      name: (pick('preferred_username') ?? pick('name') ?? pick('email') ?? claims.sub).slice(0, 256),
    },
  };
};

/** Reads the provider's discovery document with the settings saved (the Test button of the Access page). */
export const testOidc = async (): Promise<{ issuer: string; authorizationEndpoint: string; redirectUri: string }> => {
  const settings = await getOidcSettings({ ...process.env, OIDC_ENABLED: 'true' });
  if (!settings) {
    throw new OidcError('Set the issuer, the client ID and the public address first', 'auth_oidc_not_configured');
  }
  try {
    const metadata = (await configFor(settings, true)).serverMetadata();
    return { issuer: metadata.issuer, authorizationEndpoint: metadata.authorization_endpoint ?? '', redirectUri: settings.redirectUri };
  } catch (error) {
    throw new OidcError(
      `The provider did not answer as an OIDC provider: ${error instanceof Error ? error.message : String(error)}`,
      'auth_oidc_failed'
    );
  }
};
