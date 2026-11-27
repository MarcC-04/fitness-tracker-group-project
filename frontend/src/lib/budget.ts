import { getSession, getSessionGeneration, isSessionExpired, Session } from './session';

export type Purchase = { id: string; description: string; amount_cents: number; purchased_on: string };
export type PurchaseInput = Omit<Purchase, 'id'>;
export type WeeklyBudget = { week_start: string; week_end: string; weekly_budget_cents: number | null;
  total_spent_cents: number; remaining_budget_cents: number | null; over_budget: boolean | null };
export const MAX_PURCHASE_CENTS = 2147483647;
export const MAX_BUDGET_CENTS = 10000000;

// Accept either decimal separator (mobile keyboards vary); never accept grouping,
// exponential notation or fractions of a cent. All arithmetic here uses integers.
export function euroToCents(input: string, max = MAX_PURCHASE_CENTS): number | null {
  const value = input.trim();
  if (!/^(?:\d+(?:[.,]\d{0,2})?|[.,]\d{1,2})$/.test(value)) return null;
  const [whole, fraction = ''] = value.replace(',', '.').split('.');
  const cents = Number(whole || '0') * 100 + Number((fraction + '00').slice(0, 2));
  return Number.isSafeInteger(cents) && cents >= 0 && cents <= max ? cents : null;
}
export function centsInput(cents: number): string {
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
}
export function euros(cents: number): string {
  const amount = Math.abs(cents);
  const whole = String(Math.floor(amount / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${cents < 0 ? '-' : ''}€${whole}.${String(amount % 100).padStart(2, '0')}`;
}
export function isDateOnly(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '0001-01-01') return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
export function localToday(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
export function shiftDate(value: string, days: number): string | null {
  if (!isDateOnly(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  const result = date.toISOString().slice(0, 10);
  return isDateOnly(result) ? result : null;
}
export function weekOf(value: string): string | null {
  if (!isDateOnly(value)) return null;
  const day = new Date(`${value}T00:00:00Z`).getUTCDay();
  const start = shiftDate(value, -(day + 6) % 7);
  return start && shiftDate(start, 6) ? start : null;
}
export function displayDate(value: string): string {
  const [year, month, day] = value.split('-');
  return `${Number(day)} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(month) - 1]} ${year}`;
}
export function budgetUsage(summary: WeeklyBudget) {
  const budget = summary.weekly_budget_cents;
  const percent = budget === null ? null : budget === 0 ? (summary.total_spent_cents > 0 ? 100 : 0) :
    Math.round(summary.total_spent_cents / budget * 100);
  return { percent, fill: percent === null ? 0 : Math.min(100, Math.max(0, percent)) };
}
export class BudgetError extends Error {
  constructor(message: string, readonly status = 0) { super(message); }
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new BudgetError('Invalid budget service response.');
  return value as Record<string, unknown>;
}
const integer = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value);
export function purchase(value: unknown): Purchase {
  const row = record(value);
  if (typeof row.id !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(row.id) ||
    typeof row.description !== 'string' || !row.description.trim() || !integer(row.amount_cents) ||
    row.amount_cents < 0 || row.amount_cents > MAX_PURCHASE_CENTS ||
    typeof row.purchased_on !== 'string' || !isDateOnly(row.purchased_on)) throw new BudgetError('Invalid purchase response.');
  return { id: row.id, description: row.description, amount_cents: row.amount_cents, purchased_on: row.purchased_on };
}
export function purchasePage(value: unknown, week: string): Purchase[] {
  const row = record(value);
  if (!Array.isArray(row.purchases) || row.week_start !== week || row.week_end !== shiftDate(week, 6)) {
    throw new BudgetError('Invalid purchase history response.');
  }
  const purchases = row.purchases.map(purchase);
  if (purchases.some(item => item.purchased_on < week || item.purchased_on > String(row.week_end))) {
    throw new BudgetError('Invalid purchase dates in history.');
  }
  return purchases;
}
export function weeklyBudget(value: unknown, week: string): WeeklyBudget {
  const row = record(value);
  const budget = row.weekly_budget_cents, spent = row.total_spent_cents;
  if (row.week_start !== week || row.week_end !== shiftDate(week, 6) || !integer(spent) || spent < 0 ||
    !(budget === null || (integer(budget) && budget >= 0 && budget <= MAX_BUDGET_CENTS)) ||
    row.remaining_budget_cents !== (budget === null ? null : budget - spent) ||
    row.over_budget !== (budget === null ? null : spent > budget)) throw new BudgetError('Invalid weekly budget response.');
  return { week_start: week, week_end: String(row.week_end), weekly_budget_cents: budget,
    total_spent_cents: spent, remaining_budget_cents: row.remaining_budget_cents as number | null,
    over_budget: row.over_budget as boolean | null };
}
export function savedPurchase(value: unknown): Purchase { return purchase(record(value).purchase); }
export function savedBudget(value: unknown, userId: string) {
  const profile = record(record(value).profile);
  if (profile.id !== userId || typeof profile.weekly_food_budget !== 'number' || !Number.isFinite(profile.weekly_food_budget) ||
    profile.weekly_food_budget < 0 || profile.weekly_food_budget > 100000) throw new BudgetError('Invalid saved budget response.');
}

// Use the shared verified session, checking storage identity before and after I/O.
// Authentication lifecycle and logout remain owned by useAuthenticatedSession.
export async function budgetRequest(session: Session, generation: number, parent: AbortSignal,
  path: string, method = 'GET', body?: object, service = 'budget'): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  const cancel = () => { clearTimeout(timer); controller.abort(); };
  parent.addEventListener('abort', cancel);
  const check = async () => {
    const stored = await getSession();
    if (generation !== getSessionGeneration() || stored?.access_token !== session.access_token || isSessionExpired(session)) {
      throw new BudgetError('Your session needs to be verified again.', 401);
    }
    if (parent.aborted || controller.signal.aborted) throw new BudgetError('Request cancelled. Please refresh and try again.');
  };
  try {
    await check();
    const response = await fetch(`${process.env.EXPO_PUBLIC_API_URL}${path}`, {
      method, signal: controller.signal, headers: { Authorization: `Bearer ${session.access_token}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (response.status === 401) throw new BudgetError('Your session needs to be verified again.', 401);
    if (response.status < 200 || response.status >= 300) {
      const data = await response.json().catch(() => null);
      throw new BudgetError(typeof data?.error === 'string' ? data.error :
        response.status === 429 ? 'Too many requests. Please wait and try again.' : `The ${service} service is unavailable. Please try again.`, response.status);
    }
    const data: unknown = await response.json();
    await check();
    return data;
  } catch (error) {
    if (error instanceof BudgetError) throw error;
    throw new BudgetError(`Unable to reach the ${service} service. Check your connection and try again.`);
  } finally {
    clearTimeout(timer);
    parent.removeEventListener('abort', cancel);
  }
}
