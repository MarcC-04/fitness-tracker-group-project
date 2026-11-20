import { useCallback, useEffect, useRef, useState } from 'react';
import { getSession, getSessionGeneration, isSessionExpired, Session, SessionStorageError } from '../lib/session';

export const GOALS = ['Lose weight', 'Build muscle', 'Get fitter'];
export const LEVELS = ['Beginner', 'Intermediate', 'Advanced'];
type Form = { goal: string; level: string; age: string; height: string; weight: string };
type Errors = Partial<Record<keyof Form, string>>;
const EMPTY_FORM: Form = { goal: '', level: '', age: '', height: '', weight: '' };
const EMPTY = { owner: '', form: EMPTY_FORM, loaded: false, dirty: false,
  loading: false, saving: false, loadFailed: false, errors: {} as Errors, error: '', message: '' };

type RequestScope = {
  owner: string; generation: number; session: Session; active: boolean; busy: boolean;
  controller?: AbortController; timer?: ReturnType<typeof setTimeout>;
};

class ProfileError extends Error {
  constructor(message: string, readonly unauthorized = false) { super(message); }
}

function numericInput(value: unknown): string {
  if (value === null) return '';
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Invalid profile.');
  return String(value);
}

function toForm(data: unknown, userId: string): Form {
  const row = (data as { profile?: Record<string, unknown> } | null)?.profile;
  if (!row || row.id !== userId ||
    !(row.goal === null || GOALS.includes(row.goal as string)) ||
    !(row.level === null || LEVELS.includes(row.level as string))) throw new Error('Invalid profile.');
  return {
    goal: row.goal === null ? '' : row.goal as string,
    level: row.level === null ? '' : row.level as string,
    age: numericInput(row.age), height: numericInput(row.height_cm), weight: numericInput(row.weight_kg),
  };
}

async function checkStoredSession(scope: RequestScope) {
  const saved = await getSession();
  if (saved?.access_token !== scope.session.access_token || scope.generation !== getSessionGeneration()) {
    throw new ProfileError('Your session needs to be verified again.', true);
  }
}

async function profileRequest(scope: RequestScope, method: 'GET' | 'PUT', signal: AbortSignal, body?: object) {
  await checkStoredSession(scope);
  const res = await fetch(`${process.env.EXPO_PUBLIC_API_URL}/api/profile`, {
    method, signal, headers: {
      Authorization: `Bearer ${scope.session.access_token}`,
      ...(method === 'PUT' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (res.status === 401) throw new ProfileError('Your session needs to be verified again.', true);
  if (res.status !== 200) {
    const data = await res.json().catch(() => null);
    throw new ProfileError(res.status === 400 && typeof data?.error === 'string' ? data.error :
      res.status === 429 ? 'Too many requests. Please wait a minute and try again.' :
        'The profile service is unavailable. Please try again.');
  }
  const form = toForm(await res.json(), scope.session.user.id);
  await checkStoredSession(scope);
  return form;
}

function validate(form: Form): Errors {
  const errors: Errors = {};
  if (!GOALS.includes(form.goal)) errors.goal = 'Choose a goal.';
  if (!LEVELS.includes(form.level)) errors.level = 'Choose your fitness level.';
  for (const [field, min, max, label] of [
    ['age', 13, 100, 'age'], ['height', 50, 300, 'height in cm'], ['weight', 20, 500, 'weight in kg'],
  ] as const) {
    const value = Number(form[field]);
    if (!form[field].trim() || !Number.isFinite(value) || value < min || value > max ||
      (field === 'age' && !Number.isInteger(value))) {
      errors[field] = `Enter ${field === 'age' ? 'a whole-number age' : label} between ${min} and ${max}.`;
    }
  }
  return errors;
}

export function useProfile(session: Session | null, retryAuthentication: () => void) {
  const owner = session ? `${getSessionGeneration()}:${session.user.id}:${session.access_token}` : '';
  const [state, setState] = useState(EMPTY);
  const [retry, setRetry] = useState(0);
  const current = useRef<RequestScope | null>(null);
  const ownerRef = useRef(owner);
  const stateRef = useRef(state);
  const authRetry = useRef(retryAuthentication);
  const recheckedOwner = useRef('');
  ownerRef.current = owner;
  stateRef.current = state;
  authRetry.current = retryAuthentication;

  const run = useCallback(async (scope: RequestScope, method: 'GET' | 'PUT', body?: object) => {
    scope.busy = true;
    const controller = new AbortController();
    scope.controller = controller;
    const timer = setTimeout(() => controller.abort(), 10_000);
    scope.timer = timer;
    const isCurrent = () => scope.active && current.current === scope && ownerRef.current === scope.owner &&
      scope.generation === getSessionGeneration() && !isSessionExpired(scope.session);
    setState((previous) => ({
      ...(previous.owner === scope.owner ? previous : EMPTY), owner: scope.owner,
      loading: method === 'GET', saving: method === 'PUT', loadFailed: false, error: '', message: '', errors: {},
    }));
    try {
      const form = await profileRequest(scope, method, controller.signal, body);
      if (controller.signal.aborted) throw new Error('Request aborted.');
      if (isCurrent()) {
        recheckedOwner.current = '';
        setState({ ...EMPTY, owner: scope.owner, form, loaded: true,
          message: method === 'PUT' ? 'Profile saved.' : '' });
      }
    } catch (error) {
      if (isCurrent()) {
        setState((previous) => ({ ...previous, loadFailed: method === 'GET', error: error instanceof ProfileError ? error.message :
          error instanceof SessionStorageError ? 'Unable to read your saved session. Check device storage and try again.' :
          `Unable to ${method === 'GET' ? 'load' : 'save'} your profile. Check your connection and try again.` }));
        // If /me succeeds but Profile still returns 401, stop and offer manual retry.
        if (error instanceof ProfileError && error.unauthorized && recheckedOwner.current !== scope.owner) {
          recheckedOwner.current = scope.owner;
          authRetry.current();
        }
      }
    } finally {
      clearTimeout(timer);
      scope.busy = false;
      if (isCurrent()) setState((previous) => ({ ...previous, loading: false, saving: false }));
      else if (scope.active && current.current === scope && scope.generation !== getSessionGeneration()) {
        authRetry.current();
      }
    }
  }, []);

  useEffect(() => {
    if (!session) { current.current = null; return; }
    const scope: RequestScope = { owner, session, generation: getSessionGeneration(), active: true, busy: false };
    current.current = scope;
    // Keep a draft through same-session foreground verification or an auth outage.
    const draft = stateRef.current;
    if (draft.owner === owner && draft.loaded && draft.dirty) {
      setState((previous) => ({ ...previous, loading: false, saving: false }));
    } else {
      void run(scope, 'GET');
    }
    return () => {
      scope.active = false;
      scope.controller?.abort();
      clearTimeout(scope.timer);
    };
  }, [session, owner, retry, run]);

  function change(field: keyof Form, value: string) {
    if (current.current?.busy) return;
    setState((previous) => previous.owner !== owner ? previous : {
      ...previous, form: { ...previous.form, [field]: value }, dirty: true, message: '',
      errors: { ...previous.errors, [field]: undefined },
    });
  }

  async function save() {
    const scope = current.current;
    const draft = stateRef.current;
    if (!scope?.active || scope.busy || scope.owner !== owner || draft.owner !== owner || !draft.loaded ||
      scope.generation !== getSessionGeneration() || isSessionExpired(scope.session)) return;
    const errors = validate(draft.form);
    setState((previous) => ({ ...previous, errors, message: '', error: '' }));
    if (Object.keys(errors).length) return;
    recheckedOwner.current = '';
    await run(scope, 'PUT', {
      goal: draft.form.goal, level: draft.form.level, age: Number(draft.form.age),
      height_cm: Number(draft.form.height), weight_kg: Number(draft.form.weight),
    });
  }

  // Never render the previous account's draft while a new effect is starting.
  const visible = state.owner === owner ? state : { ...EMPTY, loading: !!session };
  return { ...visible, change, save, retryLoad: () => { recheckedOwner.current = ''; setRetry((value) => value + 1); } };
}
