import { useCallback, useEffect, useRef, useState } from 'react';
import { getSessionGeneration, isSessionExpired, Session } from '../lib/session';
import { createdWorkout, detail, history, isWorkoutId, savedEntry, summary, templateDetail, templatePage,
  TemplateSummary, Workout, WorkoutError, WorkoutSummary, WorkoutTemplate, workoutRequest } from '../lib/workouts';

type Operation = { kind: 'start' } | { kind: 'complete' } | { kind: 'delete' } |
  { kind: 'exercise'; exerciseName: string; exerciseOrder: number } |
  { kind: 'set'; exerciseId: string; setNumber: number; reps: number; weight: number } |
  { kind: 'editExercise'; exerciseId: string; exerciseName: string } |
  { kind: 'editSet'; exerciseId: string; setId: string; changes: { reps?: number; weight?: number } };
type Scope = { owner: string; session: Session; generation: number; workoutId?: string;
  active: boolean; busy: boolean; controller: AbortController };
type Pending = { owner: string; operation: Operation; onConfirmed?: () => void };
type TemplateOperation = { kind: 'save'; name: string } | { kind: 'start' | 'delete'; templateId: string };
type State = { owner: string; workouts: WorkoutSummary[]; workout: Workout | null;
  loaded: boolean; loading: boolean; saving: boolean; needsReload: boolean; error: string; message: string;
  templates: TemplateSummary[]; template: WorkoutTemplate | null; templatesLoaded: boolean;
  templatesLoading: boolean; templateOffset: number; hasMoreTemplates: boolean; templateNeedsReload: boolean };
const EMPTY: State = { owner: '', workouts: [], workout: null, loaded: false, loading: false,
  saving: false, needsReload: false, error: '', message: '', templates: [], template: null,
  templatesLoaded: false, templatesLoading: false, templateOffset: 0, hasMoreTemplates: false, templateNeedsReload: false };

function matches(workout: Workout | null, operation: Operation) {
  if (!workout) return false;
  if (operation.kind === 'complete') return workout.completed_at !== null;
  if (operation.kind === 'exercise') return workout.workout_exercises.some(exercise =>
    exercise.exercise_order === operation.exerciseOrder && exercise.exercise_name === operation.exerciseName.toUpperCase());
  if (operation.kind === 'set') return workout.workout_exercises.find(exercise => exercise.id === operation.exerciseId)
    ?.workout_sets.some(set => set.set_number === operation.setNumber && set.reps === operation.reps && set.weight === operation.weight) ?? false;
  if (operation.kind === 'editExercise') return workout.workout_exercises.some(exercise =>
    exercise.id === operation.exerciseId && exercise.exercise_name === operation.exerciseName.toUpperCase());
  if (operation.kind === 'editSet') {
    const set = workout.workout_exercises.find(exercise => exercise.id === operation.exerciseId)
      ?.workout_sets.find(set => set.id === operation.setId);
    return !!set && Object.entries(operation.changes).every(([field, value]) => set[field as 'reps' | 'weight'] === value);
  }
  return false;
}
const savedMessage = (operation: Operation) => operation.kind === 'delete' ? 'Workout removed.' : operation.kind === 'complete' ? 'Workout completed.' :
  operation.kind === 'exercise' || operation.kind === 'editExercise' ? 'Exercise saved.' : 'Set saved.';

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
  const pendingTemplate = useRef<{ owner: string; kind: TemplateOperation['kind']; scope: Scope } | null>(null);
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
    let data: unknown;
    try {
      data = await workoutRequest(scope.session, scope.generation, scope.controller.signal,
        scope.workoutId ? `/${scope.workoutId}` : '');
    } catch (error) {
      const unresolved = pending.current;
      // Confirm an interrupted DELETE by reading absence, never by repeating it.
      if (scope.workoutId && unresolved?.owner === scope.owner && unresolved.operation.kind === 'delete' &&
          error instanceof WorkoutError && error.status === 404) {
        if (!isCurrent(scope)) return false;
        pending.current = null;
        setState(previous => ({ ...previous, owner: scope.owner, workout: null, loaded: true,
          loading: false, needsReload: false, error: '', message: 'Workout removed.' }));
        unresolved.onConfirmed?.();
        return true;
      }
      throw error;
    }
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
    const interrupted = pendingTemplate.current;
    if (interrupted?.owner === scope.owner && interrupted.scope !== scope) {
      pendingTemplate.current = null;
      setState(previous => ({ ...previous, templateNeedsReload: interrupted.kind !== 'start',
        error: 'A template request was interrupted. Check saved templates and workout history before repeating it.' }));
    }
    return !!message;
  }, [isCurrent]);

  useEffect(() => {
    if (!session) { current.current = null; return; }
    const scope: Scope = { owner, session, generation: getSessionGeneration(), workoutId,
      active: true, busy: true, controller: new AbortController() };
    current.current = scope;
    if (pending.current?.owner !== owner) pending.current = null;
    if (pendingTemplate.current?.owner !== owner) pendingTemplate.current = null;
    setState(previous => ({ ...(previous.owner === owner ? previous : EMPTY), owner,
      loading: true, saving: false, templatesLoading: false, error: '', message: '' }));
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
    if (!scope || !isCurrent(scope) || scope.busy || snapshot.owner !== owner || !snapshot.loaded || snapshot.needsReload || snapshot.templateNeedsReload) return;
    const correction = operation.kind === 'editExercise' || operation.kind === 'editSet' || operation.kind === 'delete';
    if (operation.kind !== 'start' && (!snapshot.workout || (snapshot.workout.completed_at !== null && !correction))) return;
    scope.busy = true;
    pending.current = { owner, operation, onConfirmed };
    setState(previous => ({ ...previous, saving: true, error: '', message: '' }));
    let confirmed = false, failure: unknown;
    try {
      let path = scope.workoutId ? `/${scope.workoutId}` : '';
      let method = 'POST', body: object | undefined = {};
      if (operation.kind === 'exercise') {
        path += '/exercises';
        body = { exerciseName: operation.exerciseName, exerciseOrder: operation.exerciseOrder };
      } else if (operation.kind === 'set') {
        path += `/exercises/${operation.exerciseId}/sets`;
        body = { setNumber: operation.setNumber, reps: operation.reps, weight: operation.weight };
      } else if (operation.kind === 'editExercise') {
        path += `/exercises/${operation.exerciseId}`; method = 'PATCH';
        body = { exerciseName: operation.exerciseName };
      } else if (operation.kind === 'editSet') {
        path += `/exercises/${operation.exerciseId}/sets/${operation.setId}`; method = 'PATCH';
        body = operation.changes;
      } else if (operation.kind === 'complete') { path += '/complete'; method = 'PATCH'; }
      else if (operation.kind === 'delete') { method = 'DELETE'; body = undefined; }
      let result: unknown;
      try {
        result = await workoutRequest(scope.session, scope.generation, scope.controller.signal, path, method, body);
        if (operation.kind === 'start') {
          const created = createdWorkout(result, scope.session.user.id);
          if (!isCurrent(scope)) return;
          pending.current = null;
          return created.id;
        }
        if (operation.kind === 'delete') {
          if (result !== null) throw new WorkoutError('Invalid deletion response.');
        } else if (operation.kind === 'complete') {
          const completed = summary(result);
          if (completed.id !== scope.workoutId || completed.completed_at === null) throw new WorkoutError('Invalid completion response.');
          if (isCurrent(scope)) setState(previous => ({ ...previous,
            workout: previous.workout ? { ...previous.workout, completed_at: completed.completed_at } : null }));
        } else savedEntry(result, operation.kind === 'editExercise' ? operation.exerciseId :
          operation.kind === 'editSet' ? operation.setId : undefined);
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
      if (confirmed) {
        pending.current = null;
        if (operation.kind === 'delete') {
          setState(previous => ({ ...previous, workout: null, error: '', message: 'Workout removed.' }));
          onConfirmed?.();
          return;
        }
        onConfirmed?.();
      }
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

  async function readTemplates(scope: Scope, offset = 0) {
    const rows = templatePage(await workoutRequest(scope.session, scope.generation, scope.controller.signal,
      `?offset=${offset}`, 'GET', undefined, 'workout-templates'), offset);
    if (!isCurrent(scope)) return;
    setState(previous => previous.owner !== scope.owner ? previous : ({ ...previous,
      templates: offset ? [...new Map([...previous.templates, ...rows].map(row => [row.id, row])).values()] : rows,
      template: offset ? previous.template : null, templatesLoaded: true,
      templateOffset: offset + rows.length, hasMoreTemplates: rows.length === 50, templateNeedsReload: false }));
  }

  async function browseTemplates(append = false, templateId?: string) {
    const scope = current.current;
    if (!scope || !isCurrent(scope) || scope.busy || (append && !stateRef.current.hasMoreTemplates)) return;
    scope.busy = true;
    setState(previous => ({ ...previous, templatesLoading: true, error: '', message: '',
      template: templateId ? null : previous.template }));
    try {
      if (templateId) {
        const data = templateDetail(await workoutRequest(scope.session, scope.generation, scope.controller.signal,
          `/${templateId}`, 'GET', undefined, 'workout-templates'), templateId);
        if (isCurrent(scope)) setState(previous => previous.owner === scope.owner ? { ...previous, template: data } : previous);
      } else await readTemplates(scope, append ? stateRef.current.templateOffset : 0);
    } catch (error) {
      if (isCurrent(scope)) setState(previous => ({ ...previous,
        error: error instanceof WorkoutError ? error.message : 'Unable to load saved templates.' }));
      handleAuth(scope, error);
    } finally {
      scope.busy = false;
      if (isCurrent(scope)) setState(previous => ({ ...previous, templatesLoading: false }));
    }
  }

  async function changeTemplate(operation: TemplateOperation, onConfirmed?: () => void): Promise<string | undefined> {
    const scope = current.current, snapshot = stateRef.current;
    if (!scope || !isCurrent(scope) || scope.busy || snapshot.owner !== owner || !snapshot.loaded || snapshot.needsReload || snapshot.templateNeedsReload) return;
    if (operation.kind === 'save' && !snapshot.workout?.workout_exercises.length) return;
    scope.busy = true;
    pendingTemplate.current = { owner, kind: operation.kind, scope };
    setState(previous => ({ ...previous, saving: true, error: '', message: '' }));
    let confirmed = false, failure: unknown;
    const request = (path: string, method = 'GET', body?: object) =>
      workoutRequest(scope.session, scope.generation, scope.controller.signal, path, method, body, 'workout-templates');
    try {
      try {
        if (operation.kind === 'save') {
          templateDetail(await request('', 'POST', { name: operation.name, workoutId: scope.workoutId }));
        } else if (operation.kind === 'start') {
          const workout = createdWorkout(await request(`/${operation.templateId}/start`, 'POST', {}), scope.session.user.id);
          if (isCurrent(scope)) return workout.id;
          return;
        } else await request(`/${operation.templateId}`, 'DELETE');
        confirmed = true;
      } catch (error) { failure = error; }

      if (!isCurrent(scope)) { handleAuth(scope, failure); return; }
      if (failure instanceof WorkoutError && ([400, 401, 429].includes(failure.status) ||
        (operation.kind === 'save' && failure.status === 404))) {
        if (pendingTemplate.current?.scope === scope) pendingTemplate.current = null;
        const message = failure.message;
        setState(previous => ({ ...previous, error: message }));
        handleAuth(scope, failure);
        return;
      }
      // DELETE can be confirmed by absence after a lost response. Never repeat a write automatically.
      if (operation.kind === 'delete' && !confirmed) {
        try { await request(`/${operation.templateId}`); }
        catch (error) {
          if (error instanceof WorkoutError && error.status === 404) confirmed = true;
          else if (error instanceof WorkoutError && error.status === 401) { handleAuth(scope, error); return; }
        }
      }
      if (!isCurrent(scope)) return;
      if (confirmed) onConfirmed?.();
      const uncertainStart = operation.kind === 'start' && !(failure instanceof WorkoutError && failure.status === 404);
      try {
        if (uncertainStart) await load(scope);
        else await readTemplates(scope);
        if (!isCurrent(scope)) return;
        setState(previous => ({ ...previous,
          message: confirmed ? operation.kind === 'save' ? 'Template saved.' : 'Template deleted.' : '',
          error: confirmed ? '' : uncertainStart ? 'A workout may have been started. Check workout history before starting another.' :
            operation.kind === 'save' ? 'A template may have been saved. Check saved templates before saving again.' :
              failure instanceof WorkoutError ? failure.message : 'The template change could not be confirmed. Check saved templates before retrying.' }));
      } catch (error) {
        if (isCurrent(scope)) setState(previous => ({ ...previous,
          needsReload: uncertainStart || previous.needsReload,
          templateNeedsReload: !uncertainStart || previous.templateNeedsReload,
          error: uncertainStart ? 'A workout may have been started. Reload workout history before starting another.' :
            'Refresh saved templates before continuing; the request result could not be fully confirmed.' }));
        handleAuth(scope, error);
      }
    } finally {
      scope.busy = false;
      if (isCurrent(scope)) {
        if (pendingTemplate.current?.scope === scope) pendingTemplate.current = null;
        setState(previous => ({ ...previous, saving: false }));
      }
    }
  }

  const visible = state.owner === owner ? state : { ...EMPTY, loading: !!session };
  return { ...visible, owner, mutate, browseTemplates, changeTemplate,
    reload: () => { recheckedOwner.current = ''; setRetry(value => value + 1); } };
}
