import { useCallback, useEffect, useRef, useState } from 'react';
import { getSessionGeneration, isSessionExpired, Session } from '../lib/session';
import { createdWorkout, detail, history, isWorkoutId, savedEntry, summary,
  Workout, WorkoutError, WorkoutSummary, workoutRequest } from '../lib/workouts';

type Operation = { kind: 'start' } | { kind: 'complete' } |
  { kind: 'exercise'; exerciseName: string; exerciseOrder: number } |
  { kind: 'set'; exerciseId: string; setNumber: number; reps: number; weight: number };
type Scope = { owner: string; session: Session; generation: number; workoutId?: string;
  active: boolean; busy: boolean; controller: AbortController };
type Pending = { owner: string; operation: Operation; onConfirmed?: () => void };
type State = { owner: string; workouts: WorkoutSummary[]; workout: Workout | null;
  loaded: boolean; loading: boolean; saving: boolean; needsReload: boolean; error: string; message: string };
const EMPTY: State = { owner: '', workouts: [], workout: null, loaded: false, loading: false,
  saving: false, needsReload: false, error: '', message: '' };

function matches(workout: Workout | null, operation: Operation) {
  if (!workout) return false;
  if (operation.kind === 'complete') return workout.completed_at !== null;
  if (operation.kind === 'exercise') return workout.workout_exercises.some(exercise =>
    exercise.exercise_order === operation.exerciseOrder && exercise.exercise_name === operation.exerciseName.toUpperCase());
  if (operation.kind === 'set') return workout.workout_exercises.find(exercise => exercise.id === operation.exerciseId)
    ?.workout_sets.some(set => set.set_number === operation.setNumber && set.reps === operation.reps && set.weight === operation.weight) ?? false;
  return false;
}
const savedMessage = (operation: Operation) => operation.kind === 'complete' ? 'Workout completed.' :
  operation.kind === 'exercise' ? 'Exercise saved.' : 'Set saved.';

export function useWorkouts(session: Session | null, retryAuthentication: () => void, workoutId?: string) {
  const owner = session ? `${getSessionGeneration()}:${session.user.id}:${session.access_token}:${workoutId ?? 'history'}` : '';
  const [state, setState] = useState(EMPTY);
  const [retry, setRetry] = useState(0);
  const current = useRef<Scope | null>(null);
  const ownerRef = useRef(owner);
  const stateRef = useRef(state);
  const authRetry = useRef(retryAuthentication);
  const recheckedOwner = useRef('');
  const pending = useRef<Pending | null>(null);
  ownerRef.current = owner; stateRef.current = state; authRetry.current = retryAuthentication;

  const isCurrent = useCallback((scope: Scope) => scope.active && current.current === scope &&
    ownerRef.current === scope.owner && scope.generation === getSessionGeneration() && !isSessionExpired(scope.session), []);
  const handleAuth = useCallback((scope: Scope, error: unknown) => {
    if (!scope.active || current.current !== scope) return;
    if ((error instanceof WorkoutError && error.status === 401) || scope.generation !== getSessionGeneration()) {
      if (recheckedOwner.current !== scope.owner) {
        recheckedOwner.current = scope.owner;
        authRetry.current();
      }
    }
  }, []);

  const load = useCallback(async (scope: Scope) => {
    const data = await workoutRequest(scope.session, scope.generation, scope.controller.signal,
      scope.workoutId ? `/${scope.workoutId}` : '');
    const workout = scope.workoutId ? detail(data, scope.workoutId) : null;
    const workouts = scope.workoutId ? [] : history(data);
    if (!isCurrent(scope)) return false;
    recheckedOwner.current = '';
    let message = '';
    const unresolved = pending.current;
    if (unresolved?.owner === scope.owner) {
      if (matches(workout, unresolved.operation)) {
        unresolved.onConfirmed?.();
        message = savedMessage(unresolved.operation);
      }
      pending.current = null;
    }
    setState(previous => ({ ...previous, owner: scope.owner, workout, workouts, loaded: true,
      loading: false, needsReload: false, error: '', message }));
    return !!message;
  }, [isCurrent]);

  useEffect(() => {
    if (!session) { current.current = null; return; }
    const scope: Scope = { owner, session, generation: getSessionGeneration(), workoutId,
      active: true, busy: true, controller: new AbortController() };
    current.current = scope;
    if (pending.current?.owner !== owner) pending.current = null;
    setState(previous => ({ ...(previous.owner === owner ? previous : EMPTY), owner,
      loading: true, saving: false, error: '', message: '' }));
    if (workoutId !== undefined && !isWorkoutId(workoutId)) {
      scope.busy = false;
      setState({ ...EMPTY, owner, error: 'Invalid workout link. Return to workout history.' });
      return () => { scope.active = false; scope.controller.abort(); };
    }
    void load(scope).catch(error => {
      if (isCurrent(scope)) setState(previous => ({ ...previous,
        workout: error instanceof WorkoutError && error.status === 404 ? null : previous.workout,
        loaded: false, error: error instanceof WorkoutError ? error.message : 'Unable to load workouts.' }));
      handleAuth(scope, error);
    }).finally(() => {
      scope.busy = false;
      if (isCurrent(scope)) setState(previous => ({ ...previous, loading: false }));
    });
    return () => { scope.active = false; scope.controller.abort(); };
  }, [session, owner, workoutId, retry, load, isCurrent, handleAuth]);

  async function mutate(operation: Operation, onConfirmed?: () => void): Promise<string | undefined> {
    const scope = current.current, snapshot = stateRef.current;
    if (!scope || !isCurrent(scope) || scope.busy || snapshot.owner !== owner || !snapshot.loaded || snapshot.needsReload) return;
    if (operation.kind !== 'start' && (!snapshot.workout || snapshot.workout.completed_at !== null)) return;
    scope.busy = true;
    pending.current = { owner, operation, onConfirmed };
    setState(previous => ({ ...previous, saving: true, error: '', message: '' }));
    let confirmed = false, failure: unknown;
    try {
      let path = scope.workoutId ? `/${scope.workoutId}` : '';
      let method = 'POST', body: object = {};
      if (operation.kind === 'exercise') {
        path += '/exercises';
        body = { exerciseName: operation.exerciseName, exerciseOrder: operation.exerciseOrder };
      } else if (operation.kind === 'set') {
        path += `/exercises/${operation.exerciseId}/sets`;
        body = { setNumber: operation.setNumber, reps: operation.reps, weight: operation.weight };
      } else if (operation.kind === 'complete') { path += '/complete'; method = 'PATCH'; }
      let result: unknown;
      try {
        result = await workoutRequest(scope.session, scope.generation, scope.controller.signal, path, method, body);
        if (operation.kind === 'start') {
          const created = createdWorkout(result, scope.session.user.id);
          if (!isCurrent(scope)) return;
          pending.current = null;
          return created.id;
        }
        if (operation.kind === 'complete') {
          const completed = summary(result);
          if (completed.id !== scope.workoutId || completed.completed_at === null) throw new WorkoutError('Invalid completion response.');
          if (isCurrent(scope)) setState(previous => ({ ...previous,
            workout: previous.workout ? { ...previous.workout, completed_at: completed.completed_at } : null }));
        } else savedEntry(result);
        confirmed = true;
      } catch (error) { failure = error; }

      if (!isCurrent(scope)) { handleAuth(scope, failure); return; }
      if (failure instanceof WorkoutError && [400, 401, 429].includes(failure.status)) {
        pending.current = null;
        const message = failure.message;
        setState(previous => ({ ...previous, error: message }));
        handleAuth(scope, failure);
        return;
      }
      if (confirmed) { pending.current = null; onConfirmed?.(); }
      // Never automatically repeat a write. Read authoritative state after a write or conflict.
      try {
        const reconciled = await load(scope);
        if (!isCurrent(scope)) return;
        setState(previous => ({ ...previous,
          message: confirmed || reconciled ? savedMessage(operation) : '',
          error: confirmed || reconciled ? '' : operation.kind === 'start' ?
            'A workout may have been started. Check the recent sessions before starting another.' :
            failure instanceof WorkoutError ? failure.message : 'The save could not be confirmed. Check the recorded entries before retrying.',
        }));
      } catch (error) {
        if (isCurrent(scope)) setState(previous => ({ ...previous, needsReload: true,
          workout: error instanceof WorkoutError && error.status === 404 ? null : previous.workout,
          error: confirmed ? 'Saved, but the latest workout could not be loaded. Reload before continuing.' :
            'The result could not be confirmed. Reload server data before trying again.' }));
        handleAuth(scope, error);
      }
    } finally {
      scope.busy = false;
      if (isCurrent(scope)) setState(previous => ({ ...previous, saving: false }));
      else handleAuth(scope, failure);
    }
  }

  const visible = state.owner === owner ? state : { ...EMPTY, loading: !!session };
  return { ...visible, owner, mutate,
    reload: () => { recheckedOwner.current = ''; setRetry(value => value + 1); } };
}
