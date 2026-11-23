import { beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import request from "supertest";
import app from "../src/app.js";
import { supabase } from "../src/supabase.js";
import { summarizeProgress } from "../src/workoutProgress.js";

const uuid = number => "30000000-0000-0000-0000-" + String(number).padStart(12, "0");
const userA = uuid(1), userB = uuid(2);
const completed = "2026-11-23T11:00:00Z";
let getUser;
beforeEach(() => {
    getUser = vi.fn().mockResolvedValue({ data: { user: { id: userA } }, error: null });
    createClient.mockReturnValue({ auth: { getUser } });
});
function database(rows, pageSize = 500) {
    const queries = [];
    supabase.from.mockImplementation(table => {
        let cursor = "", owner;
        const query = {
            table, select: vi.fn().mockReturnThis(),
            eq: vi.fn((field, value) => { owner = value; return query; }),
            not: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(),
            gt: vi.fn((field, value) => { cursor = value; return query; }),
            limit: vi.fn(async limit => ({
                data: (rows[table] || []).filter(row => row.id > cursor && (!row.owner || row.owner === owner))
                    .sort((a, b) => a.id.localeCompare(b.id)).slice(0, Math.min(limit, pageSize)),
                error: null,
            })),
        };
        queries.push(query);
        return query;
    });
    return queries;
}
const read = (token = "progress-token", query = "") => request(app).get("/api/workouts/progress" + query)
    .set("Authorization", "Bearer " + token);
function seed() {
    return {
        workouts: [{ id: uuid(10), completed_at: completed }],
        workout_exercises: [{ id: uuid(20), workout_id: uuid(10), exercise_name: "BENCHPRESS" }],
        workout_sets: [{ id: uuid(30), workout_exercise_id: uuid(20), weight: 45 }],
    };
}

describe("GET /api/workouts/progress", () => {
    it("returns completed summaries and performed maxima without matching the UUID detail route", async () => {
        const queries = database(seed());
        const response = await read();
        expect(response.status).toBe(200);
        expect(response.headers["cache-control"]).toBe("no-store");
        expect(response.body).toEqual({
            completed_workouts: [{ id: uuid(10), completed_at: completed }],
            exercises: [{ name: "BENCHPRESS", points: [{ workout_id: uuid(10), completed_at: completed, max_weight: 45 }] }],
        });
        expect(getUser).toHaveBeenCalledWith("progress-token");
        for (const query of queries) {
            expect(query.select.mock.calls.flat().join(" ")).not.toMatch(/target_sets|started_at/);
            expect(query.order).toHaveBeenCalledWith("id", { ascending: true });
            expect(query.limit).toHaveBeenCalledWith(500);
        }
    });
    it("checks verified ownership and completion on every table and page, ignoring supplied IDs", async () => {
        const queries = database(seed(), 1);
        expect((await read("progress-token", "?user_id=" + userB + "&limit=1")).status).toBe(200);
        const paths = {
            workouts: ["user_id", "completed_at"],
            workout_exercises: ["workouts.user_id", "workouts.completed_at"],
            workout_sets: ["workout_exercises.workouts.user_id", "workout_exercises.workouts.completed_at"],
        };
        for (const query of queries) {
            expect(query.eq).toHaveBeenCalledExactlyOnceWith(paths[query.table][0], userA);
            expect(query.not).toHaveBeenCalledExactlyOnceWith(paths[query.table][1], "is", null);
        }
    });
    it("reads more than 50 workouts and past a lower provider cap, including independently paged sets", async () => {
        const rows = { workouts: [], workout_exercises: [], workout_sets: [] };
        for (let index = 0; index < 61; index++) {
            rows.workouts.push({ id: uuid(100 + index), completed_at: completed });
            rows.workout_exercises.push({ id: uuid(200 + index), workout_id: uuid(100 + index), exercise_name: "SQUAT" });
            rows.workout_sets.push(
                { id: uuid(300 + index * 2), workout_exercise_id: uuid(200 + index), weight: 20 },
                { id: uuid(301 + index * 2), workout_exercise_id: uuid(200 + index), weight: 40 + index });
        }
        const queries = database(rows, 7);
        const response = await read();
        expect(response.status).toBe(200);
        expect(response.body.completed_workouts).toHaveLength(61);
        expect(response.body.exercises[0].points).toHaveLength(61);
        expect(response.body.exercises[0].points.at(-1).max_weight).toBe(100);
        for (const table of Object.keys(rows)) {
            const pages = queries.filter(query => query.table === table);
            expect(pages.length).toBeGreaterThan(2);
            expect(pages[1].gt).toHaveBeenCalledWith("id", rows[table][6].id);
        }
    });
    it("returns empty progress without querying child tables when no workouts are completed", async () => {
        database({});
        expect((await read()).body).toEqual({ completed_workouts: [], exercises: [] });
        expect(supabase.from).toHaveBeenCalledExactlyOnceWith("workouts");
    });
    it("isolates concurrent accounts and never returns another account's workout or set", async () => {
        const rows = seed();
        for (const table of Object.keys(rows)) rows[table][0].owner = userA;
        rows.workouts.push({ id: uuid(11), completed_at: completed, owner: userB });
        rows.workout_exercises.push({ id: uuid(21), workout_id: uuid(11), exercise_name: "SQUAT", owner: userB });
        rows.workout_sets.push({ id: uuid(31), workout_exercise_id: uuid(21), weight: 100, owner: userB });
        database(rows, 1);
        getUser.mockImplementation(async token => ({ data: { user: { id: token === "a" ? userA : userB } }, error: null }));
        const [a, b] = await Promise.all([read("a", "?user_id=" + userB), read("b", "?user_id=" + userA)]);
        expect(a.body.exercises.map(exercise => exercise.name)).toEqual(["BENCHPRESS"]);
        expect(b.body.exercises.map(exercise => exercise.name)).toEqual(["SQUAT"]);
        expect(a.body.completed_workouts[0].id).toBe(uuid(10));
        expect(b.body.completed_workouts[0].id).toBe(uuid(11));
    });
    it.each([null, "invalid", "expired"])("rejects credentials %s before database access", async token => {
        getUser.mockResolvedValue({ data: null, error: { code: token === "expired" ? "session_expired" : "bad_jwt" } });
        const response = token ? await read(token) : await request(app).get("/api/workouts/progress");
        expect(response.status).toBe(401);
        expect(supabase.from).not.toHaveBeenCalled();
    });
    it.each(["workouts", "workout_exercises", "workout_sets"])("sanitizes a %s read failure without partial statistics", async table => {
        database(seed());
        const original = supabase.from.getMockImplementation();
        supabase.from.mockImplementation(name => {
            const query = original(name);
            if (name === table) query.limit.mockResolvedValue({ data: null, error: { message: "Private database detail" } });
            return query;
        });
        const response = await read();
        expect(response.status).toBe(500);
        expect(response.body).toEqual({ error: "Unable to retrieve workout progress." });
        expect(response.headers["cache-control"]).toBe("no-store");
    });
    it("fails the whole request if a later page fails", async () => {
        const queries = database(seed(), 1);
        const original = supabase.from.getMockImplementation();
        supabase.from.mockImplementation(table => {
            const query = original(table);
            if (table === "workouts" && queries.filter(item => item.table === table).length === 2) {
                query.limit.mockRejectedValue(new Error("Connection lost"));
            }
            return query;
        });
        expect((await read()).status).toBe(500);
    });
});

describe("Performed strength progression", () => {
    it("normalizes names, combines repeated exercises in one workout and sorts by completion", () => {
        const workouts = [
            { id: uuid(10), completed_at: "2026-11-24T10:00:00Z", started_at: "2026-11-01T10:00:00Z" },
            { id: uuid(11), completed_at: "2026-11-23T10:00:00Z" },
            { id: uuid(12), completed_at: null },
        ];
        const exercises = [
            { id: uuid(20), workout_id: uuid(10), exercise_name: "benchpress", target_sets: [{ weight: 999 }] },
            { id: uuid(21), workout_id: uuid(10), exercise_name: "BENCHPRESS" },
            { id: uuid(22), workout_id: uuid(11), exercise_name: "BENCHPRESS" },
            { id: uuid(23), workout_id: uuid(11), exercise_name: "SQUAT", target_sets: [{ weight: 900 }] },
            { id: uuid(24), workout_id: uuid(12), exercise_name: "UNFINISHED" },
        ];
        const sets = [
            { workout_exercise_id: uuid(20), weight: 40 }, { workout_exercise_id: uuid(21), weight: 45.5 },
            { workout_exercise_id: uuid(22), weight: 0 }, { workout_exercise_id: uuid(24), weight: 500 },
        ];
        const result = summarizeProgress(workouts, exercises, sets);
        expect(result.completed_workouts.map(row => row.id)).toEqual([uuid(11), uuid(10)]);
        expect(result.exercises).toEqual([
            { name: "BENCHPRESS", points: [
                { workout_id: uuid(11), completed_at: workouts[1].completed_at, max_weight: 0 },
                { workout_id: uuid(10), completed_at: workouts[0].completed_at, max_weight: 45.5 },
            ] },
            { name: "SQUAT", points: [] },
        ]);
    });
    it("ignores unusable weights and never invents points for exercises without performed sets", () => {
        const rows = seed();
        const sets = [null, -1, Infinity, "30", NaN].map(weight => ({ workout_exercise_id: uuid(20), weight }));
        expect(summarizeProgress(rows.workouts, rows.workout_exercises, sets).exercises).toEqual([
            { name: "BENCHPRESS", points: [] },
        ]);
        expect(summarizeProgress([{ id: uuid(10), completed_at: null }], rows.workout_exercises, rows.workout_sets))
            .toEqual({ completed_workouts: [], exercises: [] });
    });
});
