import { useEffect, useRef, useState } from 'react';
import { getSessionGeneration, isSessionExpired, Session } from '../lib/session';
import { workoutRequest, WorkoutError } from '../lib/workouts';
import { activityWeeks, progressData, WorkoutProgress } from '../lib/workoutProgress';

type State = { owner: string; source: Session | null; revision: number;
  data: WorkoutProgress | null; loading: boolean; error: string };
const EMPTY: State = { owner: '', source: null, revision: 0, data: null, loading: false, error: '' };

export function useWorkoutProgress(session: Session | null, retryAuthentication: () => void) {
  const owner = session ? getSessionGeneration() + ':' + session.user.id + ':' + session.access_token : '';
  const [state, setState] = useState(EMPTY);
  const [retry, setRetry] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const authRetry = useRef(retryAuthentication);
  const recheckedOwner = useRef('');
  useEffect(() => { authRetry.current = retryAuthentication; }, [retryAuthentication]);

  // Recompute local calendar weeks at midnight, including while this screen
  // remains open. Foreground verification supplies a fresh session as well.
  useEffect(() => {
    if (!session) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function tick() {
      if (!active) return;
      const instant = Date.now();
      setNow(instant);
      const date = new Date(instant);
      const midnight = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
      timer = setTimeout(tick, midnight.getTime() - instant + 50);
    }
    void Promise.resolve().then(tick);
    return () => { active = false; clearTimeout(timer); };
  }, [session]);

  useEffect(() => {
    if (!session) return;
    let active = true;
    const generation = getSessionGeneration();
    const controller = new AbortController();
    const isCurrent = () => active && generation === getSessionGeneration() && !isSessionExpired(session);
    const initial = { ...EMPTY, owner, source: session, revision: retry };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error('Progress request timed out.'));
        controller.abort();
      }, 10_000);
    });
    void Promise.resolve().then(() => {
      if (!isCurrent()) return;
      setState({ ...initial, loading: true });
      return Promise.race([workoutRequest(session, generation, controller.signal, '/progress'), timeout]);
    }).then(value => {
      if (!isCurrent() || controller.signal.aborted || value === undefined) return;
      const data = progressData(value);
      recheckedOwner.current = '';
      setNow(Date.now());
      setState({ ...initial, data });
    }).catch(error => {
      if (!isCurrent()) return;
      const unauthorized = error instanceof WorkoutError && error.status === 401;
      setState({ ...initial, error: unauthorized ? error.message :
        error instanceof WorkoutError && error.status === 429 ? 'Too many requests. Please wait a minute and try again.' :
          'Unable to load workout progress. Check your connection and try again.' });
      if (unauthorized && recheckedOwner.current !== owner) {
        recheckedOwner.current = owner;
        authRetry.current();
      }
    }).finally(() => {
      clearTimeout(timer);
      if (active && generation !== getSessionGeneration()) authRetry.current();
    });
    return () => { active = false; controller.abort(); clearTimeout(timer); };
  }, [session, owner, retry]);

  const visible = state.owner === owner && state.source === session && state.revision === retry
    ? state : { ...EMPTY, loading: !!session };
  return { ...visible, owner,
    weeks: activityWeeks(visible.data?.completed_workouts ?? [], now),
    reload: () => { recheckedOwner.current = ''; setRetry(value => value + 1); },
  };
}
