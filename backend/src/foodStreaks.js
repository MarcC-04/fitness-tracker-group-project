const DAY_MS = 86_400_000;

export function streakDateFormatter(timezone) {
    // Intl also accepts numeric offsets on some Node versions. Require a named zone.
    if (typeof timezone !== "string" || !/^[A-Za-z][A-Za-z0-9_+/-]*$/.test(timezone)) return null;
    try {
        return new Intl.DateTimeFormat("en-US", {
            timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
        });
    } catch (error) {
        if (error instanceof RangeError) return null;
        throw error;
    }
}

export function foodStreaks(rows, formatter, now = new Date()) {
    // Convert each local calendar label to a day number. Consecutive labels
    // differ by one even when the elapsed time between local midnights varies.
    function calendarDay(instant) {
        const parts = formatter.formatToParts(instant);
        const year = parts.find(({ type }) => type === "year").value.padStart(4, "0");
        const month = parts.find(({ type }) => type === "month").value;
        const day = parts.find(({ type }) => type === "day").value;
        return Date.parse(`${year}-${month}-${day}T00:00:00Z`) / DAY_MS;
    }

    const today = calendarDay(now);
    const days = new Set();
    for (const { eaten_at } of rows) {
        if (!eaten_at) continue;
        const instant = Date.parse(eaten_at);
        if (!Number.isFinite(instant)) continue;
        const day = calendarDay(instant);
        if (day <= today) days.add(day);
    }

    let previousDay;
    let run = 0;
    let longestStreak = 0;
    for (const day of [...days].sort((a, b) => a - b)) {
        run = day === previousDay + 1 ? run + 1 : 1;
        longestStreak = Math.max(longestStreak, run);
        previousDay = day;
    }

    return {
        currentStreak: previousDay === today || previousDay === today - 1 ? run : 0,
        longestStreak,
        loggedToday: days.has(today),
    };
}
