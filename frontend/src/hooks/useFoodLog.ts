import { useCallback, useEffect, useRef, useState } from 'react';
import { getSessionGeneration, isSessionExpired, Session } from '../lib/session';
import { dayRange, eatenAt, entryList, food, Food, FoodInput, FoodLogEntry, FoodLogError,
  foodList, foodLogRequest, savedEntry } from '../lib/foodLog';

type Scope = { owner: string; session: Session; generation: number; active: boolean; busy: boolean; controller: AbortController };
type State = { owner: string; foods: Food[]; entries: FoodLogEntry[]; loaded: boolean; loading: boolean;
  saving: boolean; needsReload: boolean; error: string; message: string };
type Operation = { kind: 'log'; foodId: number; grams: number } |
  { kind: 'create'; values: FoodInput; grams: number } | { kind: 'delete'; id: FoodLogEntry['id'] };
const EMPTY: State = { owner: '', foods: [], entries: [], loaded: false, loading: false,
  saving: false, needsReload: false, error: '', message: '' };

export function useFoodLog(session: Session | null, retryAuthentication: () => void, day: string, today: string) {
  const owner = session ? `${getSessionGeneration()}:${session.user.id}:${session.access_token}:${day}` : '';
  const [state, setState] = useState(EMPTY);
  const [retry, setRetry] = useState(0);
  const scopeRef = useRef<Scope | null>(null);
  const ownerRef = useRef(owner);
  const stateRef = useRef(state);
  const authRetry = useRef(retryAuthentication);
  const recheckedOwner = useRef('');
  ownerRef.current = owner; stateRef.current = state; authRetry.current = retryAuthentication;
  const isCurrent = useCallback((scope: Scope) => scope.active && scopeRef.current === scope && ownerRef.current === scope.owner &&
    scope.generation === getSessionGeneration() && !isSessionExpired(scope.session), []);
  // Re-verify the session once per owner on a 401, then let the auth guard decide.
  const handleAuth = useCallback((scope: Scope, error: unknown) => {
    if (scope.active && scopeRef.current === scope && ownerRef.current === scope.owner &&
      error instanceof FoodLogError && error.status === 401 && recheckedOwner.current !== scope.owner) {
      recheckedOwner.current = scope.owner;
      authRetry.current();
    }
  }, []);
  const load = useCallback(async (scope: Scope) => {
    const range = dayRange(day);
    if (!range) throw new FoodLogError('Choose a valid day.');
    const request = (path: string) => foodLogRequest(scope.session, scope.generation, scope.controller.signal, path);
    const [foods, entries] = await Promise.all([
      request('/api/foods').then(foodList),
      request(`/api/food-logs?from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}`)
        .then(data => entryList(data, range)),
    ]);
    if (!isCurrent(scope)) return;
    recheckedOwner.current = '';
    setState(previous => ({ ...previous, owner: scope.owner, foods, entries, loaded: true,
      loading: false, needsReload: false, error: '' }));
  }, [day, isCurrent]);

  useEffect(() => {
    if (!session) { scopeRef.current = null; return; }
    const scope: Scope = { owner, session, generation: getSessionGeneration(), active: true,
      busy: true, controller: new AbortController() };
    scopeRef.current = scope;
    setState(previous => ({ ...(previous.owner === owner ? previous : EMPTY), owner,
      loading: true, saving: false, error: '', message: '' }));
    void load(scope).catch(error => {
      if (isCurrent(scope)) setState(previous => ({ ...previous, loaded: false, needsReload: true,
        error: error instanceof FoodLogError ? error.message : 'Unable to load your food log.' }));
      handleAuth(scope, error);
    }).finally(() => {
      scope.busy = false;
      if (isCurrent(scope)) setState(previous => ({ ...previous, loading: false }));
    });
    return () => { scope.active = false; scope.controller.abort(); };
  }, [session, owner, retry, load, isCurrent, handleAuth]);

  async function mutate(operation: Operation, onConfirmed: () => void) {
    const scope = scopeRef.current;
    const snapshot = stateRef.current;
    if (!scope || !isCurrent(scope) || scope.busy || snapshot.owner !== owner || !snapshot.loaded || snapshot.needsReload) return;
    scope.busy = true;
    setState(previous => ({ ...previous, saving: true, error: '', message: '' }));
    const request = (path: string, method: string, body?: object) =>
      foodLogRequest(scope.session, scope.generation, scope.controller.signal, path, method, body);
    let failure: unknown, confirmed = false, createdFood = false;
    const message = operation.kind === 'delete' ? 'Entry removed.' : 'Food logged.';
    try {
      if (operation.kind === 'delete') {
        await request(`/api/food-logs/${encodeURIComponent(String(operation.id))}`, 'DELETE');
      } else {
        let foodId = operation.kind === 'log' ? operation.foodId : 0;
        if (operation.kind === 'create') {
          foodId = food(await request('/api/foods', 'POST', operation.values)).id;
          createdFood = true;
        }
        savedEntry(await request('/api/food-logs', 'POST',
          { food_id: foodId, grams: operation.grams, eaten_at: eatenAt(day, today) }), foodId);
      }
      if (!isCurrent(scope)) return;
      confirmed = true;
      onConfirmed();
    } catch (error) {
      failure = error;
      if (!isCurrent(scope)) return;
      handleAuth(scope, error);
    }
    try {
      if (!isCurrent(scope)) return;
      const reason = failure instanceof FoodLogError ? failure.message : 'Unable to save.';
      // 400/401/429 did not change data (unless a new food was already saved).
      // Anything else might hide a committed write: reload before allowing another.
      if (!confirmed && !createdFood && failure instanceof FoodLogError && [400, 401, 429].includes(failure.status)) {
        setState(previous => ({ ...previous, error: reason }));
        return;
      }
      setState(previous => ({ ...previous, loaded: false, loading: true, needsReload: true, message: confirmed ? message : '' }));
      try {
        await load(scope);
        if (isCurrent(scope)) setState(previous => ({ ...previous, message: confirmed ? message : '',
          error: confirmed ? '' : createdFood
            ? `${reason} The new food was saved; select it to try logging again.`
            : `${reason}${operation.kind === 'delete' ? ' Your log was refreshed; check it before retrying.' : ' Check your log before adding again; the request may have succeeded.'}` }));
      } catch (error) {
        if (isCurrent(scope)) setState(previous => ({ ...previous, loaded: false, needsReload: true,
          error: `${confirmed ? message : 'The request could not be confirmed.'} Refresh to reload your log before making further changes.` }));
        handleAuth(scope, error);
      }
    } finally {
      scope.busy = false;
      if (isCurrent(scope)) setState(previous => ({ ...previous, saving: false, loading: false }));
    }
  }

  const visible = state.owner === owner && session ? state : EMPTY;
  return { ...visible, owner, refresh: () => { if (!scopeRef.current?.busy) setRetry(value => value + 1); },
    log: (foodId: number, grams: number, confirmed: () => void) => mutate({ kind: 'log', foodId, grams }, confirmed),
    createAndLog: (values: FoodInput, grams: number, confirmed: () => void) => mutate({ kind: 'create', values, grams }, confirmed),
    remove: (id: FoodLogEntry['id'], confirmed: () => void) => mutate({ kind: 'delete', id }, confirmed) };
}
