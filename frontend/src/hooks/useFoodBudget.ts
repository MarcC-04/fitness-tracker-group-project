import { useCallback, useEffect, useRef, useState } from 'react';
import { getSessionGeneration, isSessionExpired, Session } from '../lib/session';
import { BudgetError, budgetRequest, Purchase, PurchaseInput, purchasePage, savedBudget,
  savedPurchase, weeklyBudget, WeeklyBudget } from '../lib/budget';

type Scope = { owner: string; session: Session; generation: number; active: boolean; busy: boolean; controller: AbortController };
type State = { owner: string; summary: WeeklyBudget | null; purchases: Purchase[]; loaded: boolean;
  loading: boolean; saving: boolean; needsReload: boolean; error: string; message: string };
type Operation = { kind: 'create'; values: PurchaseInput } | { kind: 'edit'; id: string; values: PurchaseInput } |
  { kind: 'delete'; id: string } | { kind: 'budget'; cents: number };
const EMPTY: State = { owner: '', summary: null, purchases: [], loaded: false, loading: false,
  saving: false, needsReload: false, error: '', message: '' };

export function useFoodBudget(session: Session | null, retryAuthentication: () => void, week: string) {
  const owner = session ? `${getSessionGeneration()}:${session.user.id}:${session.access_token}:${week}` : '';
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
  const handleAuth = useCallback((scope: Scope, error: unknown) => {
    if (scope.active && scopeRef.current === scope && ownerRef.current === scope.owner &&
      error instanceof BudgetError && error.status === 401 && recheckedOwner.current !== scope.owner) {
      recheckedOwner.current = scope.owner;
      authRetry.current();
    }
  }, []);
  const load = useCallback(async (scope: Scope) => {
    const request = (path: string) => budgetRequest(scope.session, scope.generation, scope.controller.signal, path);
    const readPurchases = async () => {
      const rows: Purchase[] = [];
      while (true) {
        const page = purchasePage(await request(`/api/food-purchases?week=${week}&limit=100&offset=${rows.length}`), week);
        if (!page.length) return rows;
        rows.push(...page);
      }
    };
    const [summary, purchases] = await Promise.all([
      request(`/api/food-purchases/weekly?week=${week}`).then(data => weeklyBudget(data, week)), readPurchases(),
    ]);
    if (!isCurrent(scope)) return;
    recheckedOwner.current = '';
    setState(previous => ({ ...previous, owner: scope.owner, summary, purchases, loaded: true,
      loading: false, needsReload: false, error: '' }));
  }, [week, isCurrent]);

  useEffect(() => {
    if (!session) { scopeRef.current = null; return; }
    const scope: Scope = { owner, session, generation: getSessionGeneration(), active: true,
      busy: true, controller: new AbortController() };
    scopeRef.current = scope;
    setState(previous => ({ ...(previous.owner === owner ? previous : EMPTY), owner,
      loading: true, saving: false, error: '', message: '' }));
    void load(scope).catch(error => {
      if (isCurrent(scope)) setState(previous => ({ ...previous, loaded: false, needsReload: true,
        error: error instanceof BudgetError ? error.message : 'Unable to load your food budget.' }));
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
    let failure: unknown, confirmed = false;
    const message = operation.kind === 'delete' ? 'Purchase deleted.' : operation.kind === 'budget' ? 'Weekly budget saved.' : 'Purchase saved.';
    try {
      const path = operation.kind === 'budget' ? '/api/profile' :
        `/api/food-purchases${operation.kind === 'edit' || operation.kind === 'delete' ? `/${operation.id}` : ''}`;
      const method = operation.kind === 'budget' ? 'PUT' : operation.kind === 'create' ? 'POST' : operation.kind === 'edit' ? 'PATCH' : 'DELETE';
      const body = operation.kind === 'budget' ? { weekly_food_budget: operation.cents / 100 } :
        operation.kind === 'delete' ? undefined : operation.values;
      const result = await budgetRequest(scope.session, scope.generation, scope.controller.signal, path, method, body);
      if (operation.kind === 'budget') savedBudget(result, scope.session.user.id);
      else {
        const saved = savedPurchase(result);
        if (operation.kind !== 'create' && saved.id !== operation.id) throw new BudgetError('Invalid saved purchase response.');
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
      // 400/401/429 did not modify data. Other failures may hide a committed
      // mutation: read server state before enabling another write, never auto-POST.
      if (!confirmed && failure instanceof BudgetError && [400, 401, 429].includes(failure.status)) {
        setState(previous => ({ ...previous, error: failure instanceof BudgetError ? failure.message : 'Unable to save.' }));
        return;
      }
      setState(previous => ({ ...previous, loaded: false, loading: true, needsReload: true, message: confirmed ? message : '' }));
      try {
        await load(scope);
        if (isCurrent(scope)) setState(previous => ({ ...previous, message: confirmed ? message : '',
          error: confirmed ? '' : `${failure instanceof BudgetError ? failure.message : 'Unable to save.'}${operation.kind === 'create' ? ' Check purchases before adding again; the request may have succeeded.' : ' Server data refreshed; review before retrying.'}` }));
      } catch (error) {
        if (isCurrent(scope)) setState(previous => ({ ...previous, loaded: false, needsReload: true,
          error: `${confirmed ? message : 'The request could not be confirmed.'} Refresh to reload purchases and totals before making further changes.` }));
        handleAuth(scope, error);
      }
    } finally {
      scope.busy = false;
      if (isCurrent(scope)) setState(previous => ({ ...previous, saving: false, loading: false }));
    }
  }

  const visible = state.owner === owner && session ? state : EMPTY;
  return { ...visible, owner, refresh: () => { if (!scopeRef.current?.busy) setRetry(value => value + 1); },
    create: (values: PurchaseInput, confirmed: () => void) => mutate({ kind: 'create', values }, confirmed),
    edit: (id: string, values: PurchaseInput, confirmed: () => void) => mutate({ kind: 'edit', id, values }, confirmed),
    remove: (id: string, confirmed: () => void) => mutate({ kind: 'delete', id }, confirmed),
    saveBudget: (cents: number, confirmed: () => void) => mutate({ kind: 'budget', cents }, confirmed) };
}
