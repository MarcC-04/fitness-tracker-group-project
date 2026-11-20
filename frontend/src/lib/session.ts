import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

const KEY = 'auth_session';
let sessionGeneration = 0;
const sessionClearListeners = new Set<() => void>();

// A logout may finish after its screen blurs. Notify the currently focused guard.
export function subscribeToSessionClear(listener: () => void) {
  sessionClearListeners.add(listener);
  return () => { sessionClearListeners.delete(listener); };
}
let storageOperations: Promise<unknown> = Promise.resolve();

// Keep native read/compare/delete operations ordered with new login writes.
function withSessionStorage<T>(operation: () => Promise<T>): Promise<T> {
  const result = storageOperations.then(operation);
  storageOperations = result.then(() => undefined, () => undefined);
  return result;
}

export function getSessionGeneration() {
  return sessionGeneration;
}

async function readStoredSession(): Promise<string | null> {
  try {
    return Platform.OS === 'web' ? localStorage.getItem(KEY) : await SecureStore.getItemAsync(KEY);
  } catch {
    throw new SessionStorageError();
  }
}

export type Session = {
  access_token: string;
  expires_at: number;
  user: { id: string; email: string };
};

export class SessionStorageError extends Error {
  constructor() {
    super('Session storage is unavailable.');
    this.name = 'SessionStorageError';
  }
}

function isUser(value: unknown): value is Session['user'] {
  if (!value || typeof value !== 'object') return false;
  const user = value as Record<string, unknown>;
  return typeof user.id === 'string' && user.id.trim().length > 0 &&
    typeof user.email === 'string' && user.email.trim().length > 0;
}

function isSession(value: unknown): value is Session {
  if (!value || typeof value !== 'object') return false;
  const session = value as Record<string, unknown>;
  return typeof session.access_token === 'string' && /^\S+$/.test(session.access_token) &&
    typeof session.expires_at === 'number' && Number.isSafeInteger(session.expires_at) &&
    session.expires_at > 0 && session.expires_at <= Number.MAX_SAFE_INTEGER / 1000 &&
    isUser(session.user);
}

export function isSessionExpired(session: Session) {
  return session.expires_at * 1000 <= Date.now();
}

export async function saveSession(session: Session) {
  if (!isSession(session) || isSessionExpired(session)) throw new SessionStorageError();
  // Advance before queuing: a pending login must also invalidate old logout completions.
  sessionGeneration++;
  return withSessionStorage(async () => {
    try {
      const value = JSON.stringify(session);
      if (Platform.OS === 'web') {
        localStorage.setItem(KEY, value);
      } else {
        await SecureStore.setItemAsync(KEY, value);
      }
    } catch {
      throw new SessionStorageError();
    }
  });
}

export function getSession(): Promise<Session | null> {
  return withSessionStorage(async () => {
    // A storage outage is different from missing or invalid credentials.
    const value = await readStoredSession();
    if (value === null) return null;

    let session: unknown;
    try {
      session = JSON.parse(value);
    } catch {
      session = null;
    }
    if (!isSession(session) || isSessionExpired(session)) {
      // Already inside the storage queue; do not enqueue a nested clear.
      await removeStoredSession().catch(() => {});
      return null;
    }
    return session;
  });
}

// The backend returns { user: { id, email } }; cached identity is not authoritative.
export async function verifySession(session: Session, signal: AbortSignal): Promise<Session | null> {
  if (isSessionExpired(session)) return null;
  const res = await fetch(`${process.env.EXPO_PUBLIC_API_URL}/api/auth/me`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${session.access_token}` },
    signal,
  });
  if (res.status === 401) return null;
  if (res.status !== 200) throw new Error('Session verification is unavailable.');
  const data: unknown = await res.json();
  if (!data || typeof data !== 'object' || !isUser((data as Record<string, unknown>).user)) {
    throw new Error('Session verification is unavailable.');
  }
  if (isSessionExpired(session)) return null;
  return { ...session, user: (data as { user: Session['user'] }).user };
}

async function removeStoredSession() {
  try {
    if (Platform.OS === 'web') {
      localStorage.removeItem(KEY);
    } else {
      await SecureStore.deleteItemAsync(KEY);
    }
  } catch {
    throw new SessionStorageError();
  }
}

// Without an expectation, preserve the existing unconditional-clear behaviour.
export function clearSession(expected?: { access_token: string; generation: number }): Promise<boolean> {
  return withSessionStorage(async () => {
    if (expected) {
      if (expected.generation !== sessionGeneration) return false;
      const value = await readStoredSession();
      let current: unknown;
      try {
        current = value === null ? null : JSON.parse(value);
      } catch {
        return false;
      }
      if (expected.generation !== sessionGeneration || !current || typeof current !== 'object' ||
        (current as Record<string, unknown>).access_token !== expected.access_token) return false;
    }
    await removeStoredSession();
    // A login queued during native deletion will write afterwards; don't navigate over it.
    const cleared = !expected || expected.generation === sessionGeneration;
    if (cleared) {
      for (const listener of sessionClearListeners) listener();
    }
    return cleared;
  });
}
