import { describe, expect, it } from "vitest";
import { foodStreaks, streakDateFormatter } from "../src/foodStreaks.js";

const utc = streakDateFormatter("UTC");
const now = new Date("2026-01-05T12:00:00Z");
const rows = (...days) => days.map(day => ({ eaten_at: `${day}T12:00:00Z` }));

describe("foodStreaks", () => {
    it("counts unsorted and duplicate dates once across year boundaries and excludes future dates", () => {
        const history = rows("2026-01-01", "2025-12-30", "2026-01-05", "2025-12-31",
            "2026-01-04", "2026-01-04", "2026-01-06", "2026-01-07");
        expect(foodStreaks(history, utc, now)).toEqual({ currentStreak: 2, longestStreak: 3, loggedToday: true });
    });

    it("keeps yesterday's streak until the next local midnight", () => {
        const history = rows("2026-01-03", "2026-01-04");
        const zone = streakDateFormatter("America/New_York");
        expect(foodStreaks(history, zone, new Date("2026-01-06T04:59:59Z")))
            .toEqual({ currentStreak: 2, longestStreak: 2, loggedToday: false });
        expect(foodStreaks(history, zone, new Date("2026-01-06T05:00:00Z")))
            .toEqual({ currentStreak: 0, longestStreak: 2, loggedToday: false });
    });

    it("recalculates after a backdated entry bridges a gap and after a deletion", () => {
        const history = rows("2026-01-03", "2026-01-05");
        expect(foodStreaks(history, utc, now)).toEqual({ currentStreak: 1, longestStreak: 1, loggedToday: true });
        history.push(...rows("2026-01-04"));
        expect(foodStreaks(history, utc, now)).toEqual({ currentStreak: 3, longestStreak: 3, loggedToday: true });
        history.splice(1, 1);
        expect(foodStreaks(history, utc, now)).toEqual({ currentStreak: 2, longestStreak: 2, loggedToday: false });
    });

    it("uses local dates for both today and future filtering", () => {
        const zone = streakDateFormatter("Asia/Kathmandu");
        const history = ["2026-01-04T18:14:59Z", "2026-01-04T18:15:00Z", "2026-01-05T18:15:00Z"]
            .map(eaten_at => ({ eaten_at }));
        expect(foodStreaks(history, zone, new Date("2026-01-04T18:15:00Z")))
            .toEqual({ currentStreak: 2, longestStreak: 2, loggedToday: true });
    });

    it("returns zero for empty and future-only histories", () => {
        const empty = { currentStreak: 0, longestStreak: 0, loggedToday: false };
        expect(foodStreaks([], utc, now)).toEqual(empty);
        expect(foodStreaks(rows("2026-01-06", "2026-01-07"), utc, now)).toEqual(empty);
    });

    it.each([
        ["spring forward", ["2026-03-08T04:59:00Z", "2026-03-08T05:00:00Z", "2026-03-09T04:00:00Z"]],
        ["fall back", ["2026-11-01T03:59:00Z", "2026-11-01T05:30:00Z", "2026-11-01T06:30:00Z", "2026-11-02T05:00:00Z"]],
    ])("counts consecutive local dates during %s", (label, timestamps) => {
        const zone = streakDateFormatter("America/New_York");
        expect(foodStreaks(timestamps.map(eaten_at => ({ eaten_at })), zone, new Date(timestamps.at(-1))))
            .toEqual({ currentStreak: 3, longestStreak: 3, loggedToday: true });
    });
});
