# US9: Log a workout

Workouts contain exercises and sets. Each set is saved individually during the session.

## Authentication

Use [AUTH.md] to log in. Send the returned access token with every request:

```http
Authorization: Bearer <session.access_token>
```

Send request bodies as JSON. Ownership comes from the verified user, do not send `user_id`.

## Endpoints

Base URL: `http://localhost:3000`. Replace path IDs with UUIDs returned by API.

| Method | Path | JSON body | Success |
| --- | --- | --- | --- |
| POST | `/api/workouts` | `{}` | 201: session |
| POST | `/api/workouts/:workoutId/exercises` | `{"exerciseName":"benchpress","exerciseOrder":1}` | 201: exercise |
| POST | `/api/workouts/:workoutId/exercises/:exerciseId/sets` | `{"setNumber":1,"reps":10,"weight":40}` | 201: set |
| GET | `/api/workouts/:workoutId` | None | 200: session, exercises and sets |
| PATCH | `/api/workouts/:workoutId/complete` | `{}` | 200: completed session |

Start a session, keep the `id`, add an exercise, then use the exercise `id` to log sets. The returned `user_id` is the owner, not the workout ID.

Responses use snake_case. Retrieved sessions contain `workout_exercises`, each with `workout_sets`. Sort these arrays by `exercise_order` and `set_number` when displaying them.

## Validation and completion

- Exercise names accept words only with no whitespace or digits and punctuation, and are forced to uppercase.
- `exerciseOrder`, `setNumber` and `reps` must be positive numbers sent as JSON numbers.
- `weight` must be a finite JSON number greater than or equal to zero(decimals allowed).
- Exercise orders are for a workout and set numbers are unique for an exercise.
- Each exercise and set must belong to the workout and user.

Sets `completed_at` save to the server's current time. Further exercise/set additions and repeated completion requests are rejected. Wait for pending saves before completing.

## Errors

Errors of form `{"error":"Workout not found."}`.

| Status | Meaning |
| --- | --- |
| 400 | Invalid ID or input |
| 401 | Missing, invalid or expired access token |
| 404 | No matching owned workout or exercise |
| 409 | Completed workout, duplicate exercise order or duplicate set number |
| 500 | Database or server failure |

## Tests

Run from project root:

```sh
npm --prefix backend test -- tests/workouts.test.js tests/workoutAuth.test.js
npm --prefix backend test
```

Automated tests mock Supabase. The main session flow was tested manually against Supabase. The schema is in [sql/workouts.sql], is already applied to the shared project. Do not rerun its table-creation statements there.

## Future Work
Future tasks to be completed for workout logging are, allowing users to edit sets, allowing users to list past workouts, allowing users to create and use locally saved templates and creating progress graphs.