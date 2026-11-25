import { beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import request from "supertest";
import app from "../src/app.js";
import { supabase } from "../src/supabase.js";

const userId = "00000000-0000-0000-0000-000000000001";
const workoutId = "abcdef12-1234-1234-1234-abcdef123456";
const exerciseId = "00000000-0000-0000-0000-000000000003";
const openWorkout = { id: workoutId, completed_at: null };
const openExercise = { id: exerciseId, workouts: { completed_at: null } };
const setPath = `/api/workouts/${workoutId}/exercises/${exerciseId}/sets`;
const setData = { setNumber: 1, reps: 10, weight: 40 };
let getUser;

function deferred() {
    let resolve;
    const promise = new Promise((finish) => { resolve = finish; });
    return { promise, resolve };
}

function mockLookup(data) {
    return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data, error: null })
    };
}

function mockInsert(data) {
    return {
        insert: vi.fn().mockReturnThis(),
        select: vi.fn().mockResolvedValue({ data, error: null })
    };
}

function mockCompletion(id = workoutId) {
    return {
        ...mockLookup({ id, completed_at: new Date().toISOString() }),
        update: vi.fn().mockReturnThis(),
        is: vi.fn().mockReturnThis()
    };
}

describe("Deleting a workout alongside saves", () => {
    it.each([false, true])("should wait for an earlier save, including a failed save (%s), before deleting", async (fails) => {
        const gate = deferred();
        const insert = mockInsert();
        insert.select.mockReturnValue(gate.promise);
        const deletion = { ...mockLookup({ id: workoutId }), delete: vi.fn().mockReturnThis() };
        supabase.from.mockReturnValueOnce(mockLookup(openExercise))
            .mockReturnValueOnce(insert).mockReturnValueOnce(deletion);
        const saving = authenticatedRequest("post", setPath, setData);
        let deleting, responses;
        try {
            await vi.waitFor(() => expect(insert.insert).toHaveBeenCalledOnce());
            deleting = authenticatedRequest("delete", `/api/workouts/${workoutId.toUpperCase()}`);
            await vi.waitFor(() => expect(getUser).toHaveBeenCalledTimes(2));
            expect(deletion.delete).not.toHaveBeenCalled();
        } finally {
            gate.resolve(fails ? { data: null, error: { code: "failure" } } : { data: [{ id: "saved-set" }], error: null });
            responses = await Promise.all([saving, ...(deleting ? [deleting] : [])]);
        }
        expect(responses.map(response => response.status)).toEqual([fails ? 500 : 201, 204]);
    });

    it("should return 404 to a set save queued after deletion without inserting it", async () => {
        const gate = deferred();
        const deletion = { ...mockLookup(), delete: vi.fn().mockReturnThis() };
        deletion.maybeSingle.mockReturnValue(gate.promise);
        const lookup = mockLookup(null);
        supabase.from.mockReturnValueOnce(deletion).mockReturnValueOnce(lookup);
        const deleting = authenticatedRequest("delete", `/api/workouts/${workoutId}`);
        let saving, responses;
        try {
            await vi.waitFor(() => expect(deletion.delete).toHaveBeenCalledOnce());
            saving = authenticatedRequest("post", setPath, setData);
            await vi.waitFor(() => expect(getUser).toHaveBeenCalledTimes(2));
            expect(lookup.select).not.toHaveBeenCalled();
        } finally {
            gate.resolve({ data: { id: workoutId }, error: null });
            responses = await Promise.all([deleting, ...(saving ? [saving] : [])]);
        }
        expect(responses.map(response => response.status)).toEqual([204, 404]);
        expect(supabase.from).toHaveBeenCalledTimes(2);
    });
});

function authenticatedRequest(method, path, body = {}) {
    return request(app)[method](path)
        .set("Authorization", "Bearer test-token")
        .send(body)
        .then((response) => response);
}

beforeEach(() => {
    getUser = vi.fn().mockResolvedValue({ data: { user: { id: userId } }, error: null });
    createClient.mockReturnValue({ auth: { getUser } });
});

describe("Saving before workout completion", () => {
    it.each([
        ["exercise rename", `/api/workouts/${workoutId}/exercises/${exerciseId}`, { exerciseName: "squat" }],
        ["set edit", `${setPath}/00000000-0000-0000-0000-000000000004`, { weight: 45 }]
    ])("should wait for a pending %s before completing", async (label, path, body) => {
        const gate = deferred();
        const editUpdate = { ...mockLookup(), update: vi.fn().mockReturnThis() };
        editUpdate.maybeSingle.mockReturnValue(gate.promise);
        const completionLookup = mockLookup(openWorkout);
        const completionUpdate = mockCompletion();
        supabase.from
            .mockReturnValueOnce(mockLookup(openExercise))
            .mockReturnValueOnce(editUpdate)
            .mockReturnValueOnce(completionLookup)
            .mockReturnValueOnce(completionUpdate);

        const editing = authenticatedRequest("patch", path, body);
        let completing, responses;
        try {
            await vi.waitFor(() => expect(editUpdate.update).toHaveBeenCalledOnce());
            completing = authenticatedRequest("patch", `/api/workouts/${workoutId}/complete`);
            await vi.waitFor(() => expect(getUser).toHaveBeenCalledTimes(2));
            expect(completionLookup.select).not.toHaveBeenCalled();
            expect(completionUpdate.update).not.toHaveBeenCalled();
        } finally {
            gate.resolve({ data: { id: exerciseId }, error: null });
            responses = await Promise.all([editing, ...(completing ? [completing] : [])]);
        }

        expect(responses.map((response) => response.status)).toEqual([200, 200]);
        expect(completionUpdate.update).toHaveBeenCalledOnce();
    });

    it("should finish an accepted set save and exercise save before completing", async () => {
        const setLookupGate = deferred();
        const exerciseInsertGate = deferred();
        const setLookup = mockLookup();
        setLookup.maybeSingle.mockReturnValue(setLookupGate.promise);
        const setInsert = mockInsert([{ id: "saved-set" }]);
        const exerciseLookup = mockLookup(openWorkout);
        const exerciseInsert = mockInsert();
        exerciseInsert.select.mockReturnValue(exerciseInsertGate.promise);
        const completionLookup = mockLookup(openWorkout);
        const completionUpdate = mockCompletion();

        supabase.from
            .mockReturnValueOnce(setLookup)
            .mockReturnValueOnce(setInsert)
            .mockReturnValueOnce(exerciseLookup)
            .mockReturnValueOnce(exerciseInsert)
            .mockReturnValueOnce(completionLookup)
            .mockReturnValueOnce(completionUpdate);

        const savingSet = authenticatedRequest("post", setPath, setData);
        await vi.waitFor(() => expect(setLookup.maybeSingle).toHaveBeenCalledOnce());

        const savingExercise = authenticatedRequest("post", `/api/workouts/${workoutId}/exercises`, {
            exerciseName: "squat",
            exerciseOrder: 2
        });
        await vi.waitFor(() => expect(getUser).toHaveBeenCalledTimes(2));

        // Uppercase UUIDs identify the same workout and must share its queue.
        const completing = authenticatedRequest("patch", `/api/workouts/${workoutId.toUpperCase()}/complete`);

        let responses;
        try {
            await vi.waitFor(() => expect(getUser).toHaveBeenCalledTimes(3));
            expect(supabase.from).toHaveBeenCalledTimes(1);
            expect(completionUpdate.update).not.toHaveBeenCalled();

            setLookupGate.resolve({ data: openExercise, error: null });
            expect((await savingSet).status).toBe(201);
            await vi.waitFor(() => expect(exerciseInsert.select).toHaveBeenCalledOnce());
            expect(completionLookup.select).not.toHaveBeenCalled();
            expect(completionUpdate.update).not.toHaveBeenCalled();
        } finally {
            setLookupGate.resolve({ data: openExercise, error: null });
            exerciseInsertGate.resolve({ data: [{ id: "saved-exercise" }], error: null });
            responses = await Promise.all([savingSet, savingExercise, completing]);
        }

        expect(responses.map((response) => response.status)).toEqual([201, 201, 200]);
        expect(completionUpdate.update).toHaveBeenCalledOnce();
    });

    it("should keep completion waiting behind a failed save and allow a later retry", async () => {
        const insertGate = deferred();
        const setLookup = mockLookup(openExercise);
        const setInsert = mockInsert();
        setInsert.select.mockReturnValue(insertGate.promise);
        const completionLookup = mockLookup(openWorkout);
        const completionUpdate = mockCompletion();

        supabase.from
            .mockReturnValueOnce(setLookup)
            .mockReturnValueOnce(setInsert)
            .mockReturnValueOnce(completionLookup)
            .mockReturnValueOnce(completionUpdate);

        const saving = authenticatedRequest("post", setPath, setData);
        await vi.waitFor(() => expect(setInsert.select).toHaveBeenCalledOnce());

        const completing = authenticatedRequest("patch", `/api/workouts/${workoutId}/complete`);

        let responses;
        try {
            await vi.waitFor(() => expect(getUser).toHaveBeenCalledTimes(2));
            expect(completionUpdate.update).not.toHaveBeenCalled();
        } finally {
            insertGate.resolve({ data: null, error: { message: "Database unavailable" } });
            responses = await Promise.all([saving, completing]);
        }

        expect(responses[0].status).toBe(500);
        expect(responses[1].status).toBe(409);
        expect(responses[1].body).toEqual({
            error: "A save failed. Retry the save before completing the workout."
        });
        expect(completionLookup.select).not.toHaveBeenCalled();
        expect(completionUpdate.update).not.toHaveBeenCalled();

        supabase.from.mockReset();
        supabase.from
            .mockReturnValueOnce(mockLookup(openExercise))
            .mockReturnValueOnce(mockInsert([{ id: "saved-set" }]))
            .mockReturnValueOnce(completionLookup)
            .mockReturnValueOnce(completionUpdate);

        const retry = await authenticatedRequest("post", setPath, setData);
        expect(retry.status).toBe(201);

        const finished = await authenticatedRequest("patch", `/api/workouts/${workoutId}/complete`);
        expect(finished.status).toBe(200);
    });

    it("should let another workout complete while a set save is pending", async () => {
        const otherWorkoutId = "00000000-0000-0000-0000-000000000099";
        const lookupGate = deferred();
        const setLookup = mockLookup();
        setLookup.maybeSingle.mockReturnValue(lookupGate.promise);
        const otherLookup = mockLookup({ id: otherWorkoutId, completed_at: null });
        const otherCompletion = mockCompletion(otherWorkoutId);
        const setInsert = mockInsert([{ id: "saved-set" }]);

        supabase.from
            .mockReturnValueOnce(setLookup)
            .mockReturnValueOnce(otherLookup)
            .mockReturnValueOnce(otherCompletion)
            .mockReturnValueOnce(setInsert);

        const saving = authenticatedRequest("post", setPath, setData);
        await vi.waitFor(() => expect(setLookup.maybeSingle).toHaveBeenCalledOnce());

        try {
            const finished = await authenticatedRequest("patch", `/api/workouts/${otherWorkoutId}/complete`);
            expect(finished.status).toBe(200);
            expect(setInsert.insert).not.toHaveBeenCalled();
        } finally {
            lookupGate.resolve({ data: openExercise, error: null });
            await saving;
        }

        expect((await saving).status).toBe(201);
    });
});
