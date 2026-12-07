import { BudgetError, budgetRequest, isDateOnly, shiftDate } from './budget';
import { Session } from './session';

export type Nutrition = { calories: number; protein: number; carbs: number; fat: number };
export type Food = Nutrition & { id: number; name: string };
export type FoodInput = Nutrition & { name: string };
export type FoodLogEntry = { id: number | string; food_id: number; grams: number; eaten_at: string; food: Food };
export type FoodStreaks = { currentStreak: number; longestStreak: number; loggedToday: boolean };

export const MAX_GRAMS = 5000;
export const MACRO_LIMITS: Nutrition = { calories: 1000, protein: 100, carbs: 100, fat: 100 };
const NUTRIENTS = ['calories', 'protein', 'carbs', 'fat'] as const;

export const FoodLogError = BudgetError;
export function foodLogRequest(session: Session, generation: number, signal: AbortSignal,
  path: string, method = 'GET', body?: object) {
  return budgetRequest(session, generation, signal, path, method, body, 'food log');
}

export async function fetchFoodStreaks(session: Session, generation: number, signal: AbortSignal,
  timezone: string): Promise<FoodStreaks> {
  if (!timezone) throw new FoodLogError('Unable to determine your device time zone.');
  const value = await foodLogRequest(session, generation, signal,
    `/api/food-logs/streaks?timezone=${encodeURIComponent(timezone)}`);
  const row = record(value, 'Invalid food logging streak response.');
  const { currentStreak, longestStreak, loggedToday } = row;
  if (typeof currentStreak !== 'number' || !Number.isSafeInteger(currentStreak) || currentStreak < 0 ||
    typeof longestStreak !== 'number' || !Number.isSafeInteger(longestStreak) || longestStreak < currentStreak ||
    typeof loggedToday !== 'boolean' || (loggedToday && currentStreak === 0)) {
    throw new FoodLogError('Invalid food logging streak response.');
  }
  return { currentStreak, longestStreak, loggedToday };
}

// Local wall-clock time with its UTC offset, e.g. 2026-07-01T00:00:00+01:00.
// The backend needs an explicit offset; sending the user's own keeps days local.
export function offsetTimestamp(date: Date): string {
  const pad = (value: number) => String(Math.trunc(Math.abs(value))).padStart(2, '0');
  const offset = -date.getTimezoneOffset();
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:` +
    `${pad(date.getMinutes())}:${pad(date.getSeconds())}${offset < 0 ? '-' : '+'}${pad(offset / 60)}:${pad(offset % 60)}`;
}
function localMidnight(day: string): Date {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(year, month - 1, date);
}
// From local midnight to the next local midnight, so DST days are 23 or 25 hours.
export function dayRange(day: string): { from: string; to: string } | null {
  const next = shiftDate(day, 1);
  if (!isDateOnly(day) || !next) return null;
  return { from: offsetTimestamp(localMidnight(day)), to: offsetTimestamp(localMidnight(next)) };
}
// Logging for today records the current time; another day gets local noon, which
// stays on that day whatever the DST offset.
export function eatenAt(day: string, today: string, now = new Date()): string {
  if (day === today) return offsetTimestamp(now);
  const noon = localMidnight(day);
  noon.setHours(12);
  return offsetTimestamp(noon);
}

// Mobile keyboards vary between decimal points and commas.
function decimal(input: string): number | null {
  const value = input.trim().replace(',', '.');
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}
export function parseGrams(input: string): number | null {
  const grams = decimal(input);
  return grams !== null && grams > 0 && grams <= MAX_GRAMS ? grams : null;
}
export function parseNutrient(input: string, key: keyof Nutrition): number | null {
  const value = decimal(input);
  return value !== null && value <= MACRO_LIMITS[key] ? value : null;
}

export function scaled(food: Nutrition, grams: number): Nutrition {
  const factor = grams / 100;
  return { calories: food.calories * factor, protein: food.protein * factor, carbs: food.carbs * factor, fat: food.fat * factor };
}
// Mirrors the backend totals: scale each entry, sum, then round to one decimal.
export function dayTotals(entries: FoodLogEntry[]): Nutrition {
  const totals: Nutrition = { calories: 0, protein: 0, carbs: 0, fat: 0 };
  for (const entry of entries) {
    const values = scaled(entry.food, entry.grams);
    for (const key of NUTRIENTS) totals[key] += values[key];
  }
  for (const key of NUTRIENTS) totals[key] = Math.round(totals[key] * 10) / 10;
  return totals;
}
export function formatAmount(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}
export function entryTime(eatenAt: string): string {
  const date = new Date(eatenAt);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}
export function matchingFoods(foods: Food[], query: string, limit = 8): Food[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = terms.length ? foods.filter(food => terms.every(term => food.name.toLowerCase().includes(term))) : foods;
  return [...matches].sort((a, b) => a.name.localeCompare(b.name)).slice(0, limit);
}

function record(value: unknown, message: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new FoodLogError(message);
  return value as Record<string, unknown>;
}
const nonNegative = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
export function food(value: unknown): Food {
  const row = record(value, 'Invalid food response.');
  if (!Number.isSafeInteger(row.id) || (row.id as number) <= 0 || typeof row.name !== 'string' ||
    !NUTRIENTS.every(key => nonNegative(row[key]))) throw new FoodLogError('Invalid food response.');
  return { id: row.id as number, name: row.name.trim() || 'Unnamed food', calories: row.calories as number,
    protein: row.protein as number, carbs: row.carbs as number, fat: row.fat as number };
}
export function foodList(value: unknown): Food[] {
  if (!Array.isArray(value)) throw new FoodLogError('Invalid food list response.');
  // One malformed catalogue row shouldn't hide every other food.
  return value.flatMap(item => { try { return [food(item)]; } catch { return []; } });
}
export function entry(value: unknown): FoodLogEntry {
  const row = record(value, 'Invalid food log response.');
  const id = row.id;
  if (!((typeof id === 'number' && Number.isSafeInteger(id) && id > 0) || (typeof id === 'string' && id)) ||
    typeof row.grams !== 'number' || !(row.grams > 0) || typeof row.eaten_at !== 'string' ||
    !Number.isFinite(Date.parse(row.eaten_at))) throw new FoodLogError('Invalid food log response.');
  const details = food(row.foods);
  if (row.food_id !== details.id) throw new FoodLogError('Invalid food log response.');
  return { id, food_id: details.id, grams: row.grams, eaten_at: row.eaten_at, food: details };
}
// POST returns the bare row without joined food details.
export function savedEntry(value: unknown, foodId: number) {
  const row = record(value, 'Invalid saved entry response.');
  if (row.food_id !== foodId || typeof row.grams !== 'number' || !(row.grams > 0) ||
    !(typeof row.id === 'string' ? row.id : Number.isSafeInteger(row.id))) throw new FoodLogError('Invalid saved entry response.');
}
export function entryList(value: unknown, range: { from: string; to: string }): FoodLogEntry[] {
  if (!Array.isArray(value)) throw new FoodLogError('Invalid food log response.');
  const start = Date.parse(range.from), end = Date.parse(range.to);
  const entries = value.map(entry);
  if (entries.some(item => Date.parse(item.eaten_at) < start || Date.parse(item.eaten_at) >= end)) {
    throw new FoodLogError('Invalid food log dates in response.');
  }
  return entries.sort((a, b) => Date.parse(a.eaten_at) - Date.parse(b.eaten_at));
}

// Open Food Facts name search (GET /api/foods/search). Results carry no nutrition;
// choosing one imports it through GET /api/foods/barcode/:barcode.
export type OnlineResult = { barcode: string; name: string; brand: string | null; quantity: string | null; food_id: number | null };
const BARCODE = /^(?:[0-9]{8}|[0-9]{12,14})$/;
const optionalText = (value: unknown) => value === null || (typeof value === 'string' && value.length > 0);

// Automatic searches need at least three letters or numbers.
export function onlineSearchReady(input: string): boolean {
  return input.replace(/[^\p{L}\p{N}]+/gu, '').length >= 3 && input.trim().length <= 100;
}
export function onlineResults(value: unknown): OnlineResult[] {
  const row = record(value, 'Invalid search response.');
  if (!Array.isArray(row.results)) throw new FoodLogError('Invalid search response.');
  return row.results.map(item => {
    const result = record(item, 'Invalid search response.');
    if (typeof result.barcode !== 'string' || !BARCODE.test(result.barcode) || typeof result.name !== 'string' ||
      !result.name.trim() || !optionalText(result.brand) || !optionalText(result.quantity) ||
      !(result.food_id === null || (Number.isSafeInteger(result.food_id) && (result.food_id as number) > 0))) {
      throw new FoodLogError('Invalid search response.');
    }
    return { barcode: result.barcode, name: result.name.trim(), brand: result.brand as string | null,
      quantity: result.quantity as string | null, food_id: result.food_id as number | null };
  });
}
// "Coles · 1800 g", "Coles", "1800 g" or "".
export function resultDetails(result: OnlineResult): string {
  return [result.brand, result.quantity].filter(Boolean).join(' · ');
}
