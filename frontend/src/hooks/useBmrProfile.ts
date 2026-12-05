import { useEffect, useRef, useState } from 'react';
import { getSession, getSessionGeneration, isSessionExpired, type Session } from '../lib/session';

type Measurements = { age?: number; height?: number; weight?: number };
const EMPTY: Measurements = {};
const valid = (value: unknown, min: number, max: number) =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;

function measurements(data: unknown, userId: string): Measurements {
  const row = (data as { profile?: Record<string, unknown> } | null)?.profile;
  if (!row || row.id !== userId) throw new Error('Invalid Profile identity.');
  return {
    age: valid(row.age, 18, 120) && Number.isInteger(row.age) ? row.age as number : undefined,
    height: valid(row.height_cm, 50, 300) ? row.height_cm as number : undefined,
    weight: valid(row.weight_kg, 10, 500) ? row.weight_kg as number : undefined,
  };
}

// Read-only: calculator input changes never call Profile's PUT endpoint.
export function useBmrProfile(session: Session | null, retryAuthentication: () => void) {
  const owner = session ? getSessionGeneration() + ':' + session.user.id + ':' + session.access_token : '';
  const [state, setState] = useState({ owner: '', values: EMPTY, error: '' });
  const authRetry = useRef(retryAuthentication);
  const recheckedOwner = useRef('');
  useEffect(() => { authRetry.current = retryAuthentication; }, [retryAuthentication]);

  useEffect(() => {
    if (!session) return;
    let active = true;
    const generation = getSessionGeneration();
    const controller = new AbortController();
    const current = () => active && generation === getSessionGeneration() && !isSessionExpired(session);
    let cancel = () => {};
    const cancelled = new Promise<never>((resolve, reject) => {
      cancel = () => reject(new Error('Profile request cancelled.'));
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((resolve, reject) => {
      timer = setTimeout(() => { reject(new Error('Profile request timed out.')); controller.abort(); }, 10_000);
    });
    const read = async () => {
      const saved = await getSession();
      if (!current()) throw new Error('Stale request.');
      if (saved?.access_token !== session.access_token) { authRetry.current(); throw new Error('Session replaced.'); }
      const response = await fetch(process.env.EXPO_PUBLIC_API_URL + '/api/profile', {
        method: 'GET', headers: { Authorization: 'Bearer ' + session.access_token }, signal: controller.signal,
      });
      if (response.status === 401) {
        if (current() && recheckedOwner.current !== owner) {
          recheckedOwner.current = owner; authRetry.current();
        }
        throw new Error('Profile authorization failed.');
      }
      if (response.status !== 200) throw new Error('Profile unavailable.');
      const values = measurements(await response.json(), session.user.id);
      const stored = await getSession();
      if (!current()) throw new Error('Stale request.');
      if (stored?.access_token !== session.access_token) { authRetry.current(); throw new Error('Session replaced.'); }
      return values;
    };
    void Promise.race([read(), deadline, cancelled]).then(values => {
      if (current()) { recheckedOwner.current = ''; setState({ owner, values, error: '' }); }
    }).catch(() => {
      if (current()) setState({ owner, values: EMPTY, error: 'Saved details could not be loaded. You can enter your measurements below.' });
    }).finally(() => clearTimeout(timer));
    return () => { active = false; controller.abort(); cancel(); clearTimeout(timer); };
  }, [session, owner]);

  return state.owner === owner ? { ...state, loading: false } : { owner, values: EMPTY, error: '', loading: !!session };
}
