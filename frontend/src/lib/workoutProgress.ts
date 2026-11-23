import { displayDate, localToday, shiftDate, weekOf } from './budget';
import { isWorkoutId } from './workouts';

export type Completion = { id: string; completed_at: string };
export type StrengthPoint = { workout_id: string; completed_at: string; max_weight: number };
export type ExerciseProgress = { name: string; points: StrengthPoint[] };
export type WorkoutProgress = { completed_workouts: Completion[]; exercises: ExerciseProgress[] };
export type ActivityWeek = { start: string; count: number; current: boolean };

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid progress response.');
  return value as Record<string, unknown>;
}
function validId(value: unknown): string {
  if (typeof value !== 'string' || !isWorkoutId(value)) throw new Error('Invalid progress response.');
  return value;
}
function timestamp(value: unknown): string {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) throw new Error('Invalid progress response.');
  return value;
}
export function progressData(value: unknown): WorkoutProgress {
  const row = record(value);
  if (!Array.isArray(row.completed_workouts) || !Array.isArray(row.exercises)) throw new Error('Invalid progress response.');
  const completed_workouts = row.completed_workouts.map(value => {
    const item = record(value);
    return { id: validId(item.id), completed_at: timestamp(item.completed_at) };
  });
  const completionById = new Map(completed_workouts.map(item => [item.id, item.completed_at]));
  const exercises = row.exercises.map(value => {
    const item = record(value);
    if (typeof item.name !== 'string' || !/^[A-Z]+$/i.test(item.name) || !Array.isArray(item.points)) {
      throw new Error('Invalid progress response.');
    }
    const points = item.points.map(value => {
      const point = record(value);
      const workout_id = validId(point.workout_id), completed_at = timestamp(point.completed_at);
      if (typeof point.max_weight !== 'number' || !Number.isFinite(point.max_weight) || point.max_weight < 0 ||
        completionById.get(workout_id) !== completed_at) throw new Error('Invalid progress response.');
      return { workout_id, completed_at, max_weight: point.max_weight };
    }).sort((a, b) => Date.parse(a.completed_at) - Date.parse(b.completed_at) || a.workout_id.localeCompare(b.workout_id));
    return { name: item.name.toUpperCase(), points };
  }).sort((a, b) => a.name.localeCompare(b.name));
  return { completed_workouts, exercises };
}

// Calendar dates, rather than elapsed 7*24-hour intervals, preserve local
// Monday-to-Sunday boundaries through daylight saving and year changes.
export function activityWeeks(workouts: { completed_at: string | null }[], now = Date.now()): ActivityWeek[] {
  const current = weekOf(localToday(new Date(now)))!;
  const weeks = Array.from({ length: 8 }, (_, index) => ({
    start: shiftDate(current, (index - 7) * 7)!, count: 0, current: index === 7,
  }));
  const byStart = new Map(weeks.map(week => [week.start, week]));
  for (const workout of workouts) {
    if (!workout.completed_at) continue;
    const completed = Date.parse(workout.completed_at);
    if (!Number.isFinite(completed) || completed > now) continue;
    const week = byStart.get(weekOf(localToday(new Date(completed)))!);
    if (week) week.count++;
  }
  return weeks;
}
export function shortDate(value: string): string {
  return displayDate(value).split(' ').slice(0, 2).join(' ');
}
export function completionDate(value: string): string {
  return displayDate(localToday(new Date(value)));
}
export function weightLabel(value: number): string {
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value) + ' kg';
}
export function chartScale(maximum: number, whole = false): number[] {
  const step = Math.max(whole ? 1 : 0.25, Math.ceil(maximum / 4));
  return [4, 3, 2, 1, 0].map(value => value * step);
}
export function lineGeometry(points: StrengthPoint[], width: number, height = 160) {
  const top = chartScale(Math.max(0, ...points.map(point => point.max_weight)))[0];
  return points.map((point, index) => ({
    x: 24 + (points.length < 2 ? 0 : index * (width - 48) / (points.length - 1)),
    y: 20 + height * (1 - point.max_weight / top),
  }));
}
