import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BudgetError, budgetRequest, localToday, weeklyBudget, WeeklyBudget, weekOf } from '../lib/budget';
import { getSessionGeneration, isSessionExpired, Session } from '../lib/session';

type Scope = { owner: string; session: Session; generation: number; controller: AbortController; active: boolean; busy: boolean };
type State = { owner: string; summary: WeeklyBudget | null; loading: boolean; error: string };
const EMPTY: State = { owner: '', summary: null, loading: false, error: '' };

// Read-only: use the existing budget transport/parser, without loading purchase history.
export function useTreatBudget(session: Session | null, retryAuthentication: () => void) {
  const [today, setToday] = useState(() => localToday(new Date(Date.now())));
  const week = weekOf(today)!;
  const owner = session ? `${getSessionGeneration()}:${session.user.id}:${session.access_token}:${today}` : '';
  const [state, setState] = useState<State>(EMPTY);
  const scopeRef = useRef<Scope | null>(null);
  const ownerRef = useRef(owner);
  const authRetry = useRef(retryAuthentication);
  const rechecked = useRef('');
  useLayoutEffect(() => {
    ownerRef.current = owner;
    authRetry.current = retryAuthentication;
  }, [owner, retryAuthentication]);
  const current = useCallback((scope: Scope) => scope.active && scopeRef.current === scope && ownerRef.current === scope.owner &&
    scope.generation === getSessionGeneration() && !isSessionExpired(scope.session), []);
  const load = useCallback(async (scope: Scope): Promise<WeeklyBudget | null> => {
    if (!current(scope) || scope.busy) return null;
    scope.busy = true;
    // Retain display data only for this verified owner. Callers must use the
    // returned fresh summary, never this snapshot, to authorise a new spin.
    setState(previous => ({ owner: scope.owner, summary: previous.owner === scope.owner ? previous.summary : null,
      loading: true, error: '' }));
    try {
      const data = await budgetRequest(scope.session, scope.generation, scope.controller.signal, `/api/food-purchases/weekly?week=${week}`);
      const summary = weeklyBudget(data, week);
      if (!current(scope)) return null;
      rechecked.current = '';
      setState({ owner: scope.owner, summary, loading: false, error: '' });
      return summary;
    } catch (error) {
      if (!current(scope)) return null;
      setState(previous => ({ owner: scope.owner, summary: previous.owner === scope.owner ? previous.summary : null, loading: false,
        error: error instanceof BudgetError ? error.message : 'Unable to load your weekly budget. Please try again.' }));
      if (error instanceof BudgetError && error.status === 401 && rechecked.current !== scope.owner) {
        rechecked.current = scope.owner;
        authRetry.current();
      }
      return null;
    } finally { scope.busy = false; }
  }, [week, current]);

  useEffect(() => {
    if (!session) { scopeRef.current = null; return; }
    const scope: Scope = { owner, session, generation: getSessionGeneration(), controller: new AbortController(), active: true, busy: false };
    scopeRef.current = scope;
    // Start after setup so cleanup can cancel work queued by this effect.
    void Promise.resolve().then(() => load(scope));
    return () => { scope.active = false; scope.controller.abort(); };
  }, [session, owner, load]);
  useEffect(() => {
    if (!session) return;
    const now = new Date(Date.now());
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const delay = localToday(now) === today ? midnight.getTime() - now.getTime() + 50 : 0;
    const timer = setTimeout(() => setToday(localToday(new Date(Date.now()))), delay);
    return () => clearTimeout(timer);
  }, [today, session]);

  const visible = session && state.owner === owner ? state : { ...EMPTY, loading: !!session };
  return { ...visible, owner, week, refresh: () => scopeRef.current ? load(scopeRef.current) : Promise.resolve(null) };
}
