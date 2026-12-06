import { getSession, getSessionGeneration, isSessionExpired, Session } from './session';

export type WorkoutSummary = { id: string; started_at: string; completed_at: string | null; template_name?: string | null };
export type WorkoutSet = { id: string; set_number: number; reps: number; weight: number };
export type WorkoutTarget = Omit<WorkoutSet, 'id'>;
export type WorkoutExercise = {
  id: string; exercise_name: string; exercise_order: number; workout_sets: WorkoutSet[]; target_sets: WorkoutTarget[];
};
export type Workout = WorkoutSummary & { workout_exercises: WorkoutExercise[] };
export type TemplateSummary = { id: string; name: string; created_at: string };
export type WorkoutTemplate = TemplateSummary & {
  exercises: { exercise_name: string; exercise_order: number; target_sets: WorkoutTarget[] }[];
};
export const isWorkoutId = (value: string) => /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
export const MAX_WORKOUT_INTEGER = 2147483647;
export const isPositiveInteger = (value: number) => Number.isInteger(value) && value > 0 && value <= MAX_WORKOUT_INTEGER;

export class WorkoutError extends Error {
  constructor(message: string, readonly status = 0) { super(message); }
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new WorkoutError('Invalid workout response.');
  return value as Record<string, unknown>;
}
function id(value: unknown): string {
  if (typeof value !== 'string' || !isWorkoutId(value)) throw new WorkoutError('Invalid workout response.');
  return value;
}
function date(value: unknown): string {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) throw new WorkoutError('Invalid workout response.');
  return value;
}
function positiveInteger(value: unknown): number {
  if (typeof value !== 'number' || !isPositiveInteger(value)) throw new WorkoutError('Invalid workout response.');
  return value;
}
function targets(value: unknown): WorkoutTarget[] {
  if (!Array.isArray(value)) throw new WorkoutError('Invalid target sets.');
  return value.map(value => {
    const set = record(value);
    if (typeof set.weight !== 'number' || !Number.isFinite(set.weight) || set.weight < 0) throw new WorkoutError('Invalid target weight.');
    return { set_number: positiveInteger(set.set_number), reps: positiveInteger(set.reps), weight: set.weight };
  }).sort((a, b) => a.set_number - b.set_number);
}

export function nextSetValues(exercise: WorkoutExercise) {
  const nextNumber = Math.max(0, ...exercise.workout_sets.map(set => set.set_number)) + 1;
  const target = exercise.target_sets.find(set => set.set_number === nextNumber);
  return { reps: target ? String(target.reps) : '',
    weight: String(target?.weight ?? exercise.workout_sets.at(-1)?.weight ?? 0) };
}
export function summary(value: unknown): WorkoutSummary {
  const row = record(value);
  if (row.template_name !== undefined && row.template_name !== null &&
    (typeof row.template_name !== 'string' || !row.template_name.trim() || row.template_name.trim().length > 100)) {
    throw new WorkoutError('Invalid workout template name.');
  }
  return { id: id(row.id), started_at: date(row.started_at),
    completed_at: row.completed_at === null ? null : date(row.completed_at),
    ...(row.template_name === undefined ? {} : { template_name: typeof row.template_name === 'string' ? row.template_name.trim() : null }) };
}
export function workoutTitle(workout: Pick<WorkoutSummary, 'template_name' | 'started_at'>): string {
  const timestamp = new Date(workout.started_at).toLocaleString();
  return workout.template_name ? `${workout.template_name} · ${timestamp}` : timestamp;
}
export function history(value: unknown): WorkoutSummary[] {
  const rows = record(value).workouts;
  if (!Array.isArray(rows)) throw new WorkoutError('Invalid workout history response.');
  return rows.map(summary); // Preserve the API's newest-first order.
}
export function detail(value: unknown, expectedId: string): Workout {
  const row = record(value), base = summary(row);
  if (base.id.toLowerCase() !== expectedId.toLowerCase() || !Array.isArray(row.workout_exercises)) {
    throw new WorkoutError('Invalid workout response.');
  }
  const exercises = row.workout_exercises.map((value): WorkoutExercise => {
    const exercise = record(value);
    if (typeof exercise.exercise_name !== 'string' || !Array.isArray(exercise.workout_sets)) {
      throw new WorkoutError('Invalid workout response.');
    }
    const sets = exercise.workout_sets.map((value): WorkoutSet => {
      const set = record(value);
      if (typeof set.weight !== 'number' || !Number.isFinite(set.weight) || set.weight < 0) {
        throw new WorkoutError('Invalid workout response.');
      }
      return { id: id(set.id), set_number: positiveInteger(set.set_number),
        reps: positiveInteger(set.reps), weight: set.weight };
    }).sort((a, b) => a.set_number - b.set_number);
    return { id: id(exercise.id), exercise_name: exercise.exercise_name,
      exercise_order: positiveInteger(exercise.exercise_order), workout_sets: sets,
      target_sets: targets(exercise.target_sets === undefined ? [] : exercise.target_sets) };
  }).sort((a, b) => a.exercise_order - b.exercise_order);
  return { ...base, workout_exercises: exercises };
}
export function createdWorkout(value: unknown, userId: string): WorkoutSummary {
  const row = record(value);
  if (row.user_id !== userId) throw new WorkoutError('Invalid workout owner.');
  return summary(row);
}
export function savedEntry(value: unknown, expectedId?: string) {
  const savedId = id(record(value).id);
  if (expectedId && savedId.toLowerCase() !== expectedId.toLowerCase()) throw new WorkoutError('Invalid saved entry response.');
}

export function templateSummary(value: unknown): TemplateSummary {
  const row = record(value);
  if (typeof row.name !== 'string' || !row.name.trim() || row.name.trim().length > 100) throw new WorkoutError('Invalid template name.');
  return { id: id(row.id), name: row.name, created_at: date(row.created_at) };
}
export function templateDetail(value: unknown, expectedId?: string): WorkoutTemplate {
  const row = record(value), base = templateSummary(row);
  if ((expectedId && base.id.toLowerCase() !== expectedId.toLowerCase()) || !Array.isArray(row.exercises) || !row.exercises.length) {
    throw new WorkoutError('Invalid template response.');
  }
  const exercises = row.exercises.map(value => {
    const exercise = record(value);
    if (typeof exercise.exercise_name !== 'string' || !/^[A-Z]+$/.test(exercise.exercise_name)) throw new WorkoutError('Invalid template exercise.');
    return { exercise_name: exercise.exercise_name, exercise_order: positiveInteger(exercise.exercise_order),
      target_sets: targets(exercise.target_sets) };
  }).sort((a, b) => a.exercise_order - b.exercise_order);
  return { ...base, exercises };
}
export function templatePage(value: unknown, offset: number) {
  const row = record(value);
  if (row.offset !== offset || row.limit !== 50 || !Array.isArray(row.templates) || row.templates.length > 50) {
    throw new WorkoutError('Invalid template list response.');
  }
  return row.templates.map(templateSummary);
}

// Express is the only data source. Check stored login identity before and after I/O.
export async function workoutRequest(
  session: Session, generation: number, parentSignal: AbortSignal,
  path = '', method = 'GET', body?: object, resource: 'workouts' | 'workout-templates' = 'workouts',
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  const cancel = () => { clearTimeout(timer); controller.abort(); };
  parentSignal.addEventListener('abort', cancel);
  const checkLogin = async () => {
    const saved = await getSession();
    if (generation !== getSessionGeneration() || saved?.access_token !== session.access_token || isSessionExpired(session)) {
      throw new WorkoutError('Your session needs to be verified again.', 401);
    }
    if (parentSignal.aborted || controller.signal.aborted) throw new WorkoutError('Request cancelled.');
  };
  try {
    await checkLogin();
    const res = await fetch(`${process.env.EXPO_PUBLIC_API_URL}/api/${resource}${path}`, {
      method, signal: controller.signal,
      headers: { Authorization: `Bearer ${session.access_token}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (res.status === 401) throw new WorkoutError('Your session needs to be verified again.', 401);
    if (res.status < 200 || res.status >= 300) {
      const data = await res.json().catch(() => null);
      throw new WorkoutError(typeof data?.error === 'string' ? data.error :
        res.status === 429 ? 'Too many requests. Please wait and try again.' :
          'Workouts are unavailable. Please try again.', res.status);
    }
    const data: unknown = res.status === 204 ? null : await res.json();
    await checkLogin();
    return data;
  } catch (error) {
    if (error instanceof WorkoutError) throw error;
    throw new WorkoutError('Unable to reach the workout service. Please try again.');
  } finally {
    clearTimeout(timer);
    parentSignal.removeEventListener('abort', cancel);
  }
}
