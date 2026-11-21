import { GOALS, LEVELS } from '../hooks/useProfile';
import { localToday, shiftDate } from './budget';
import type { WorkoutSummary } from './workouts';

export type DashboardProfile = { displayName: string; goal: string; level: string };

// GET /profile also supports missing rows: its fields are returned as null.
export function dashboardProfile(value: unknown, userId: string): DashboardProfile {
  const row = (value as { profile?: Record<string, unknown> } | null)?.profile;
  if (!row || row.id !== userId ||
    !(row.display_name == null || typeof row.display_name === 'string') ||
    !(row.goal === null || GOALS.includes(row.goal as string)) ||
    !(row.level === null || LEVELS.includes(row.level as string))) {
    throw new Error('Invalid profile response.');
  }
  return { displayName: typeof row.display_name === 'string' ? row.display_name.trim() : '',
    goal: row.goal as string || '', level: row.level as string || '' };
}

export function workoutOverview(workouts: WorkoutSummary[], week: string, now = Date.now()) {
  const nextWeek = shiftDate(week, 7)!;
  const completed = workouts.filter(item => item.completed_at !== null)
    .sort((a, b) => Date.parse(b.completed_at!) - Date.parse(a.completed_at!));
  const completedThisWeek = completed.filter(item => {
    const timestamp = Date.parse(item.completed_at!);
    const day = localToday(new Date(timestamp));
    return timestamp <= now && day >= week && day < nextWeek;
  }).length;
  return {
    completedThisWeek,
    // The API returns up to 50 rows ordered by start time. An omitted older
    // session could have been completed this week, so never imply an exact total.
    limited: workouts.length >= 50,
    latestCompleted: completed.find(item => Date.parse(item.completed_at!) <= now) ?? null,
    ongoing: workouts.filter(item => item.completed_at === null)
      .sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at))[0] ?? null,
    recent: [...workouts].sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at)).slice(0, 3),
  };
}

export function workoutDate(value: string) {
  const date = new Date(value);
  return `${date.toLocaleDateString('en-IE', { day: 'numeric', month: 'short', year: 'numeric' })} · ${date.toLocaleTimeString('en-IE', { hour: '2-digit', minute: '2-digit' })}`;
}
