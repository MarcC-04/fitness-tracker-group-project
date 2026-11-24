import { WeeklyBudget } from './budget';

export type Treat = { id: string; name: string; priceCents: number; calories: number; color: string; kind: 'food' | 'save' };
// Example portions only. Edit defaults here; users can adjust estimates on screen.
export const TREAT_CATALOGUE: readonly Treat[] = [
  { id: 'coffee', name: 'Coffee', priceCents: 300, calories: 100, color: '#18B883', kind: 'food' },
  { id: 'pudding', name: 'Protein pudding', priceCents: 200, calories: 150, color: '#40A9FF', kind: 'food' },
  { id: 'ice-cream', name: 'Small ice cream', priceCents: 250, calories: 180, color: '#FF9860', kind: 'food' },
  { id: 'chocolate', name: 'Chocolate bar', priceCents: 150, calories: 220, color: '#A78BFA', kind: 'food' },
  { id: 'yoghurt', name: 'Yoghurt', priceCents: 120, calories: 120, color: '#F4C84A', kind: 'food' },
];
export const SAVE_MONEY: Treat = { id: 'save', name: 'Save your money', priceCents: 0, calories: 0, color: '#FF7096', kind: 'save' };

export function availableCents(summary: WeeklyBudget): number | null {
  return summary.weekly_budget_cents === null ? null : Math.max(0, summary.weekly_budget_cents - summary.total_spent_cents);
}
export function calorieAllowance(input: string): number | null | 'invalid' {
  const value = input.trim();
  if (!value) return null;
  const calories = Number(value);
  return /^\d+$/.test(value) && Number.isSafeInteger(calories) && calories <= 10000 ? calories : 'invalid';
}
export function eligibleTreats(catalogue: readonly Treat[], money: number | null, allowance: number | null): Treat[] {
  if (money === null || !Number.isSafeInteger(money) || money < 0 ||
    (allowance !== null && (!Number.isFinite(allowance) || allowance < 0))) return [];
  return [...catalogue.filter(treat => treat.kind === 'food' && Number.isSafeInteger(treat.priceCents) && treat.priceCents > 0 &&
    treat.priceCents <= money && Number.isSafeInteger(treat.calories) && treat.calories > 0 &&
    (allowance === null || treat.calories <= allowance)), SAVE_MONEY];
}
// Uniform among displayed eligible segments. Injectable input makes boundaries testable.
export function selectTreat(options: readonly Treat[], random: () => number = Math.random): Treat | null {
  if (!options.length) return null;
  const value = random();
  if (!Number.isFinite(value) || value < 0 || value >= 1) throw new Error('Random input must be in [0, 1).');
  return options[Math.floor(value * options.length)];
}
// Segment zero is centred at twelve o'clock, directly below the fixed pointer.
export function stopAngle(index: number, count: number): number {
  return 5 * 360 + (360 - index * 360 / count) % 360;
}
export function wheelSize(width: number): number { return Math.max(120, Math.min(420, width - 80)); }
