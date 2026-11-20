// Queue accepted save and completion requests for each user's workout.
const workoutQueues = new Map();

export function queueWorkoutOperation(handler, { completesWorkout = false } = {}) {
    return async (req, res, next) => {
        const key = `${req.user.id}:${req.params.workoutId.toLowerCase()}`;
        let queue = workoutQueues.get(key);
        if (!queue) {
            queue = { tail: Promise.resolve(), pending: 0, saveFailed: false };
            workoutQueues.set(key, queue);
        }

        const previous = queue.tail;
        let release;
        queue.tail = new Promise((resolve) => { release = resolve; });
        queue.pending += 1;

        // Register before waiting, so completion also waits for queued saves.
        await previous;
        let succeeded = false;
        try {
            if (completesWorkout && queue.saveFailed) {
                return res.status(409).json({
                    error: "A save failed. Retry the save before completing the workout."
                });
            }

            const result = await handler(req, res, next);
            succeeded = res.statusCode < 400;
            return result;
        } finally {
            if (!completesWorkout && !succeeded) {
                queue.saveFailed = true;
            }

            queue.pending -= 1;
            release();
            if (queue.pending === 0) {
                workoutQueues.delete(key);
            }
        }
    };
}
