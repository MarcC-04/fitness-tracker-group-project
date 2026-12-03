import { useCallback, useEffect, useRef, useState } from 'react';
import { getSessionGeneration, isSessionExpired, Session } from '../lib/session';
import { dayRange, eatenAt, entryList, food, Food, FoodInput, FoodLogEntry, FoodLogError,
  foodList, foodLogRequest, OnlineResult, onlineResults, onlineSearchReady, savedEntry } from '../lib/foodLog';

type Scope = { owner: string; session: Session; generation: number; active: boolean; busy: boolean; controller: AbortController };
// query is the text the results belong to; importing is the barcode being added.
type Online = { query: string; results: OnlineResult[]; searching: boolean; importing: string; error: string };
type State = { owner: string; foods: Food[]; entries: FoodLogEntry[]; loaded: boolean; loading: boolean;
  saving: boolean; needsReload: boolean; error: string; message: string; online: Online };
type Operation = { kind: 'log'; foodId: number; grams: number } |
  { kind: 'create'; values: FoodInput; grams: number } | { kind: 'delete'; id: FoodLogEntry['id'] };
const NO_ONLINE: Online = { query: '', results: [], searching: false, importing: '', error: '' };
const EMPTY: State = { owner: '', foods: [], entries: [], loaded: false, loading: false,
  saving: false, needsReload: false, error: '', message: '', online: NO_ONLINE };

export function useFoodLog(session: Session | null, retryAuthentication: () => void, day: string, today: string, searchText = '') {
  const owner = session ? `${getSessionGeneration()}:${session.user.id}:${session.access_token}:${day}` : '';
  const [state, setState] = useState(EMPTY);
  const [retry, setRetry] = useState(0);
  const scopeRef = useRef<Scope | null>(null);
  const ownerRef = useRef(owner);
  const stateRef = useRef(state);
  const authRetry = useRef(retryAuthentication);
  const recheckedOwner = useRef('');
  const searchSequence = useRef(0);
  const searchController = useRef<AbortController | null>(null);
  const pendingSearch = useRef('');
  const searchCache = useRef(new Map<string, OnlineResult[]>());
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
    return () => { scope.active = false; scope.controller.abort(); searchController.current?.abort(); };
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

  const cancelOnlineSearch = useCallback(() => {
    searchSequence.current++;
    searchController.current?.abort();
    searchController.current = null;
    pendingSearch.current = '';
  }, []);
  const clearOnline = useCallback(() => {
    cancelOnlineSearch();
    setState(previous => previous.online === NO_ONLINE ? previous : { ...previous, online: NO_ONLINE });
  }, [cancelOnlineSearch]);

  // Keep the existing transport and parsing; cache successful searches for this session.
  const searchOnline = useCallback(async (text: string) => {
    const scope = scopeRef.current;
    const query = text.trim().replace(/\s+/g, ' ').toLowerCase();
    if (!scope || !isCurrent(scope) || stateRef.current.owner !== owner || !stateRef.current.loaded ||
      !onlineSearchReady(query) || pendingSearch.current === query) return;
    cancelOnlineSearch();
    const sequence = searchSequence.current;
    const latest = () => isCurrent(scope) && sequence === searchSequence.current;
    const cached = searchCache.current.get(query);
    if (cached) {
      setState(previous => ({ ...previous, online: { ...NO_ONLINE, query, results: cached } }));
      return;
    }
    const controller = new AbortController();
    searchController.current = controller;
    pendingSearch.current = query;
    setState(previous => ({ ...previous, online: { ...NO_ONLINE, query, searching: true } }));
    try {
      const results = onlineResults(await foodLogRequest(scope.session, scope.generation, controller.signal,
        `/api/foods/search?q=${encodeURIComponent(query)}`));
      if (latest()) {
        searchCache.current.set(query, results);
        setState(previous => ({ ...previous, online: { ...NO_ONLINE, query, results } }));
      }
    } catch (error) {
      if (!latest()) return;
      handleAuth(scope, error);
      setState(previous => ({ ...previous, online: { ...NO_ONLINE, query,
        error: error instanceof FoodLogError ? error.message : 'Online search failed. Please try again.' } }));
    } finally {
      if (sequence === searchSequence.current) {
        pendingSearch.current = '';
        searchController.current = null;
      }
    }
  }, [owner, isCurrent, handleAuth, cancelOnlineSearch]);

  useEffect(() => { searchCache.current.clear(); }, [owner]);
  const query = searchText.trim().replace(/\s+/g, ' ').toLowerCase();
  const searchEnabled = !!session && state.owner === owner && state.loaded && !state.loading && !state.saving && !state.needsReload;
  useEffect(() => {
    clearOnline();
    if (!searchEnabled || !onlineSearchReady(query)) return;
    const timer = setTimeout(() => { void searchOnline(query); }, 600);
    return () => { clearTimeout(timer); cancelOnlineSearch(); };
  }, [query, searchEnabled, searchOnline, clearOnline, cancelOnlineSearch]);

  async function importOnline(result: OnlineResult, onImported: (item: Food) => void) {
    const scope = scopeRef.current;
    const snapshot = stateRef.current;
    if (!scope || !isCurrent(scope) || snapshot.owner !== owner || snapshot.online.importing) return;
    const known = result.food_id === null ? undefined : snapshot.foods.find(item => item.id === result.food_id);
    if (known) { onImported(known); return; }
    const sequence = searchSequence.current;
    const current = () => isCurrent(scope) && sequence === searchSequence.current;
    setState(previous => ({ ...previous, online: { ...previous.online, importing: result.barcode, error: '' } }));
    try {
      const saved = food(await foodLogRequest(scope.session, scope.generation, scope.controller.signal,
        `/api/foods/barcode/${encodeURIComponent(result.barcode)}`));
      if (!current()) return;
      setState(previous => ({ ...previous, foods: [...previous.foods.filter(item => item.id !== saved.id), saved],
        online: { ...previous.online, importing: '' } }));
      onImported(saved);
    } catch (error) {
      if (!current()) return;
      handleAuth(scope, error);
      setState(previous => ({ ...previous, online: { ...previous.online, importing: '',
        error: error instanceof FoodLogError ? error.message : `Couldn't add ${result.name}. Please try again.` } }));
    }
  }

  const visible = state.owner === owner && session ? state : EMPTY;
  return { ...visible, online: visible.online.query === query ? visible.online : NO_ONLINE, owner, refresh: () => { if (!scopeRef.current?.busy) setRetry(value => value + 1); },
    log: (foodId: number, grams: number, confirmed: () => void) => mutate({ kind: 'log', foodId, grams }, confirmed),
    createAndLog: (values: FoodInput, grams: number, confirmed: () => void) => mutate({ kind: 'create', values, grams }, confirmed),
    remove: (id: FoodLogEntry['id'], confirmed: () => void) => mutate({ kind: 'delete', id }, confirmed),
    searchOnline, importOnline,
    clearOnline };
}
