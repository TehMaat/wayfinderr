import { create } from 'zustand';

// Same rule as the backend (services/auth.ts)
export const MIN_PASSWORD_LENGTH = 8;

export type Role = 'ADMIN' | 'USER';

/** A user as the backend shows it (issue #183): never the password or the API key. */
export interface AuthUser {
  id: string;
  username: string;
  role: Role;
  disabled: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  // The OIDC identity linked (issue #185)
  oidc: { name: string; linkedAt: string | null } | null;
}

/** Sign-in with OIDC, when an administrator turned it on (issue #185). */
export interface OidcProvider {
  providerName: string;
}

/**
 * Login state of the page. 'setup' while no user exists yet, 'login' when the session is
 * missing or expired, 'ready' once logged in (with a new password to choose first when an
 * admin set it).
 */
export type AuthStatus = 'loading' | 'unreachable' | 'setup' | 'login' | 'ready';

interface AuthState {
  status: AuthStatus;
  user: AuthUser | null;
  username: string | null;
  // Signed out by the server (expired, revoked elsewhere), not by this page
  sessionEnded: boolean;
  oidc: OidcProvider | null;
  // How the last OIDC sign-in or link ended (?oidc= of the page), until shown
  oidcOutcome: string | null;
  setOidc: (oidc: OidcProvider | null) => void;
  setOidcOutcome: (outcome: string | null) => void;
  signedIn: (user: AuthUser) => void;
  signedOut: (setupRequired?: boolean, ended?: boolean) => void;
  setStatus: (status: AuthStatus) => void;
}

export const useAuthStore = create<AuthState>((set) => ({
  status: 'loading',
  user: null,
  username: null,
  sessionEnded: false,
  oidc: null,
  oidcOutcome: null,
  setOidc: (oidc) => set({ oidc }),
  setOidcOutcome: (oidcOutcome) => set({ oidcOutcome }),
  signedIn: (user) => set({ status: 'ready', user, username: user.username, sessionEnded: false }),
  signedOut: (setupRequired = false, ended = false) =>
    set((state) => ({
      status: setupRequired ? 'setup' : 'login',
      user: null,
      username: null,
      sessionEnded: ended && state.status === 'ready',
    })),
  setStatus: (status) => set({ status }),
}));

/** True when the signed-in user is an administrator (the Users and Access pages). */
export const useIsAdmin = () => useAuthStore((s) => s.user?.role === 'ADMIN');
