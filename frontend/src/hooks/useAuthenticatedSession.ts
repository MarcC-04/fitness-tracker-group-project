import { useCallback, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { clearSession, getSession, getSessionGeneration, isSessionExpired, Session, SessionStorageError, subscribeToSessionClear, verifySession } from '../lib/session';
import { authRequest, AuthRequestTimeoutError } from '../lib/authRequest';

const API_URL = process.env.EXPO_PUBLIC_API_URL;

// Keep the existing Profile lifecycle shared by every protected screen.
// Public entry waits for restoration, then shows Home or replaces it with Dashboard.
export function useAuthenticatedSession(publicEntry = false) {
  const router = useRouter();
  const logoutScope = useRef(0);
  const logoutClearingScope = useRef<number | null>(null);
  const stopVerification = useRef<() => void>(() => {});
  const [session, setSession] = useState<Session | null>(null);
  const [checking, setChecking] = useState(true);
  const [sessionError, setSessionError] = useState('');
  const [retry, setRetry] = useState(0);
  const [logoutError, setLogoutError] = useState('');
  const [loggingOut, setLoggingOut] = useState(false);

  useFocusEffect(useCallback(() => {
    logoutScope.current++;
    setLoggingOut(false);
    let active = true;
    let invalidated = false;
    let revision = 0;
    let request: AbortController | undefined;
    let requestTimer: ReturnType<typeof setTimeout> | undefined;
    let expiryTimer: ReturnType<typeof setTimeout> | undefined;
    let expected: { access_token: string; generation: number } | undefined;

    // Successful logout must cancel verification before navigating away.
    stopVerification.current = () => {
      invalidated = true;
      revision++;
      request?.abort();
      clearTimeout(requestTimer);
      clearTimeout(expiryTimer);
      setSession(null);
      setChecking(true);
    };

    async function invalidate() {
      if (!active || invalidated) return;
      const generation = expected?.generation ?? getSessionGeneration();
      if (generation !== getSessionGeneration()) {
        void checkSession();
        return;
      }
      invalidated = true;
      logoutScope.current++;
      revision++;
      request?.abort();
      clearTimeout(requestTimer);
      clearTimeout(expiryTimer);
      setSession(null);
      setChecking(true);
      // Expiry/401 still signs out locally if persistent storage cannot be cleared.
      setSessionError('');
      if (expected) await clearSession(expected).catch(() => {});
      if (!active) return;
      // A login queued during native deletion wins over this invalidation too.
      if (generation !== getSessionGeneration()) {
        invalidated = false;
        void checkSession();
        return;
      }
      if (publicEntry) setChecking(false);
      else router.replace('/login');
    }

    function scheduleExpiry(saved: Session, generation: number) {
      if (!active || invalidated) return;
      if (generation !== getSessionGeneration()) {
        void checkSession();
        return;
      }
      clearTimeout(expiryTimer);
      if (isSessionExpired(saved)) {
        void invalidate();
      } else {
        // Clamp long delays to the timer limit; recheck the clock when it fires.
        expiryTimer = setTimeout(() => scheduleExpiry(saved, generation),
          Math.min(saved.expires_at * 1000 - Date.now(), 2_147_483_647));
      }
    }

    function isCurrentAttempt(attempt: number, generation: number) {
      if (!active || invalidated || attempt !== revision) return false;
      if (generation !== getSessionGeneration()) {
        // Restart only the latest attempt. Older callbacks cannot multiply requests.
        void checkSession();
        return false;
      }
      return true;
    }

    async function checkSession() {
      if (!active || invalidated) return;
      const attempt = ++revision;
      const generation = getSessionGeneration();
      if (expected && expected.generation !== generation) {
        clearTimeout(expiryTimer);
        expected = undefined;
      }
      request?.abort();
      clearTimeout(requestTimer);
      const controller = new AbortController();
      request = controller;
      setSession(null);
      setChecking(true);
      setSessionError('');
      try {
        const saved = await getSession();
        if (!isCurrentAttempt(attempt, generation)) return;
        if (!saved) {
          await invalidate();
          return;
        }
        expected = { access_token: saved.access_token, generation };
        scheduleExpiry(saved, generation);
        if (invalidated) return;
        requestTimer = setTimeout(() => controller.abort(), 10_000);
        const verified = await verifySession(saved, controller.signal);
        if (!isCurrentAttempt(attempt, generation)) return;
        if (!verified) {
          await invalidate();
          return;
        }
        setSession(verified);
        if (publicEntry) router.replace('/dashboard');
      } catch (error) {
        if (isCurrentAttempt(attempt, generation)) {
          setSessionError(error instanceof SessionStorageError
            ? 'Unable to read your saved session. Check device storage and try again.'
            : 'Unable to verify your session right now. Check your connection and try again.');
        }
      } finally {
        if (active && attempt === revision && generation === getSessionGeneration()) {
          clearTimeout(requestTimer);
          setChecking(false);
        }
      }
    }

    const unsubscribe = subscribeToSessionClear(() => {
      // The initiating logout handles its own navigation. A refocused instance
      // or a different protected screen must invalidate immediately.
      if (logoutClearingScope.current !== logoutScope.current) void invalidate();
    });
    void checkSession();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void checkSession();
    });
    return () => {
      active = false;
      unsubscribe();
      stopVerification.current = () => {};
      logoutScope.current++;
      revision++;
      request?.abort();
      clearTimeout(requestTimer);
      clearTimeout(expiryTimer);
      subscription?.remove();
      setSession(null);
      setChecking(true);
    };
  }, [router, retry, publicEntry]));

  async function handleLogout() {
    if (!session || loggingOut) return;
    const access_token = session.access_token;
    const generation = getSessionGeneration();
    const scope = logoutScope.current;
    const isCurrent = () => scope === logoutScope.current && generation === getSessionGeneration();
    setLogoutError('');
    setLoggingOut(true);
    try {
      const res = await authRequest(`${API_URL}/api/auth/logout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${access_token}` },
      }, (res) => res);

      // Clear only this login, even if the screen has since lost focus.
      // 204 = logged out. 401 = token already invalid, so treat as logged out too.
      if (res.status === 204 || res.status === 401) {
        logoutClearingScope.current = scope;
        const cleared = await clearSession({ access_token, generation });
        if (cleared && isCurrent()) {
          stopVerification.current();
          router.replace('/');
        }
      } else if (isCurrent()) {
        setLogoutError(res.status === 429
          ? 'Too many attempts. Please wait a minute and try again.'
          : 'Log out is unavailable right now. Please try again later.');
      }
    } catch (error) {
      if (isCurrent()) {
        setLogoutError(error instanceof SessionStorageError
          ? 'Unable to clear your saved session. Check device storage and try again.'
          : error instanceof AuthRequestTimeoutError
            ? 'Request timed out. Check your connection and try again.'
            : "Can't reach the server. Is the backend running?");
      }
    } finally {
      if (logoutClearingScope.current === scope) logoutClearingScope.current = null;
      if (scope === logoutScope.current) setLoggingOut(false);
    }
  }

  return {
    session, checking, sessionError, logoutError, loggingOut, handleLogout,
    retrySession: () => setRetry((value) => value + 1),
  };
}
