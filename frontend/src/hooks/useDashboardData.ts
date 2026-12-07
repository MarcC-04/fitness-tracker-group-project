import { useEffect, useRef, useState } from 'react';
import { BudgetError, budgetRequest, localToday, weeklyBudget, weekOf } from '../lib/budget';
import { dashboardProfile } from '../lib/dashboard';
import { fetchFoodStreaks } from '../lib/foodLog';
import { getSessionGeneration, isSessionExpired, Session } from '../lib/session';
import { useWorkouts } from './useWorkouts';

type Reader<T> = (session: Session, generation: number, signal: AbortSignal, key: string) => Promise<T>;
type State<T> = { owner: string; data: T | null; loading: boolean; error: string };
const readProfile: Reader<ReturnType<typeof dashboardProfile>> = async (session, generation, signal) =>
  dashboardProfile(await budgetRequest(session, generation, signal, '/api/profile'), session.user.id);
const readBudget: Reader<ReturnType<typeof weeklyBudget>> = async (session, generation, signal, week) =>
  weeklyBudget(await budgetRequest(session, generation, signal, `/api/food-purchases/weekly?week=${week}`), week);

// Small read-only adapter for independent Dashboard sections. Requests reuse the
// existing authenticated transport; the shared session hook owns auth and logout.
function useDashboardSection<T>(session: Session | null, retryAuthentication: () => void,
  key: string, read: Reader<T>, failure: string, refreshKey = '') {
  const owner = session ? `${getSessionGeneration()}:${session.user.id}:${session.access_token}:${key}:${refreshKey}` : '';
  const [state, setState] = useState<State<T>>({ owner: '', data: null, loading: false, error: '' });
  const [retry, setRetry] = useState(0);
  const ownerRef = useRef(owner);
  const authRetry = useRef(retryAuthentication);
  const recheckedOwner = useRef('');
  ownerRef.current = owner;
  authRetry.current = retryAuthentication;

  useEffect(() => {
    if (!session) {
      setState({ owner: '', data: null, loading: false, error: '' });
      return;
    }
    let active = true;
    const generation = getSessionGeneration();
    const controller = new AbortController();
    const isCurrent = () => active && ownerRef.current === owner && generation === getSessionGeneration() && !isSessionExpired(session);
    setState({ owner, data: null, loading: true, error: '' });
    void read(session, generation, controller.signal, key).then(data => {
      if (isCurrent()) {
        recheckedOwner.current = '';
        setState({ owner, data, loading: false, error: '' });
      }
    }).catch(error => {
      if (!isCurrent()) return;
      const unauthorized = error instanceof BudgetError && error.status === 401;
      setState({ owner, data: null, loading: false, error: unauthorized ? error.message :
        error instanceof BudgetError && error.status === 429 ? 'Too many requests. Please wait a minute and try again.' : failure });
      // A data-service 401 requests shared verification, never local logout.
      // Repeated 401s after successful verification require a manual retry.
      if (unauthorized && recheckedOwner.current !== owner) {
        recheckedOwner.current = owner;
        authRetry.current();
      }
    });
    return () => { active = false; controller.abort(); };
  }, [session, owner, retry, key, read, failure]);

  const visible = state.owner === owner ? state : { data: null, loading: !!session, error: '' };
  return { ...visible, reload: () => { recheckedOwner.current = ''; setRetry(value => value + 1); } };
}

export function useDashboardData(session: Session | null, retryAuthentication: () => void) {
  const [, setDay] = useState(0);
  const today = localToday(new Date(Date.now()));
  const week = weekOf(today)!;
  useEffect(() => {
    if (!session) return;
    const now = new Date(Date.now());
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const timer = setTimeout(() => setDay(value => value + 1), midnight.getTime() - now.getTime() + 50);
    return () => clearTimeout(timer);
  }, [today, session]);
  const profile = useDashboardSection(session, retryAuthentication, 'profile', readProfile,
    'Unable to load your profile. Check your connection and try again.');
  const budget = useDashboardSection(session, retryAuthentication, week, readBudget,
    'Unable to load your weekly budget. Check your connection and try again.');
  // The shared session guard re-verifies on dashboard focus and app resume.
  // Include the local day so the midnight timer also refreshes this section.
  const timezone = session ? Intl.DateTimeFormat().resolvedOptions().timeZone : '';
  const streak = useDashboardSection(session, retryAuthentication, timezone, fetchFoodStreaks,
    'Unable to load your food logging streak. Check your connection and try again.', today);
  const workouts = useWorkouts(session, retryAuthentication);
  return { profile, budget, streak, workouts, week };
}
