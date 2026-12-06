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
| GET | `/api/workouts` | None | 200: `{ workouts: [...] }` |
| POST | `/api/workouts` | `{}` | 201: session |
| POST | `/api/workouts/:workoutId/exercises` | `{"exerciseName":"benchpress","exerciseOrder":1}` | 201: exercise |
| POST | `/api/workouts/:workoutId/exercises/:exerciseId/sets` | `{"setNumber":1,"reps":10,"weight":40}` | 201: set |
| PATCH | `/api/workouts/:workoutId/exercises/:exerciseId` | `{"exerciseName":"squat"}` | 200: updated exercise |
| PATCH | `/api/workouts/:workoutId/exercises/:exerciseId/sets/:setId` | `{"reps":8,"weight":45}` | 200: updated set |
| GET | `/api/workouts/:workoutId` | None | 200: session, exercises and sets |
| PATCH | `/api/workouts/:workoutId/complete` | `{}` | 200: completed session |
| DELETE | `/api/workouts/:workoutId` | None | 204: empty response |

Start a session, keep the `id`, add an exercise, then use the exercise `id` to log sets. The returned `user_id` is the owner, not the workout ID.

Responses use snake_case. Retrieved sessions contain `workout_exercises`, each with `workout_sets`. Sort these arrays by `exercise_order` and `set_number` when displaying them.

## Editing workouts

The PATCH routes above allow corrections to ongoing and completed workouts owned by the signed-in user. Exercise names follow the existing letters-only, uppercase rules. Set edits accept `reps`, `weight`, or both; omitted values stay unchanged. Other fields are rejected.

Edits keep the existing IDs, exercise/set positions and workout timestamps. Completion waits for earlier queued edits in the current single-server setup. No new SQL is needed because the tables already grant backend UPDATE access. The frontend provides inline editing with Save and Cancel controls.

## Cancelling and deleting workouts

Apply [sql/workout-deletion.sql](sql/workout-deletion.sql) after the existing workout SQL. It grants the backend permission to delete workouts; running the SQL does not delete any data.

Open a workout and choose **Cancel workout** for an ongoing session or **Delete workout** for a completed one, then confirm. **Keep workout** closes the confirmation without changes. Both actions use the DELETE route and permanently remove the session and its exercises/sets together. Cancellation does not mark it completed. Saved templates and other sessions are kept. Deleted completed sessions disappear from progress graphs after refresh.

The backend filters by the verified user and workout ID. Missing and other users' workouts return the same 404. Deletion shares the existing per-workout queue, waiting for earlier saves in the current single-server setup; a failed save does not stop an intentional discard. The database's existing cascading foreign keys keep deletion atomic. The frontend returns to history after success and checks for absence if the response is lost, without automatically repeating deletion.

## Saved templates

Apply [sql/workout-templates.sql](sql/workout-templates.sql) after the existing workout and locking SQL, before using this updated backend. It adds the private template table, exercise targets and the function for starting a copied session. Existing workout data is kept.

All routes require a bearer token and use the verified user ID. Templates are stored in Supabase, so the same account can use them on mobile and web through Express.

| Method | Path | JSON body | Success |
| --- | --- | --- | --- |
| POST | `/api/workout-templates` | `{"name":"Push Day","workoutId":"<uuid>"}` | 201: saved template |
| GET | `/api/workout-templates?offset=0` | None | 200: `{ templates: [...], offset: 0, limit: 50 }` |
| GET | `/api/workout-templates/:templateId` | None | 200: template and exercises |
| POST | `/api/workout-templates/:templateId/start` | `{}` | 201: new ongoing workout |
| DELETE | `/api/workout-templates/:templateId` | None | 204: empty response |

Save from an ongoing or completed workout with at least one exercise. Names accept 1-100 characters, including spaces. List results use newest-first pages of 50; increase `offset` by 50 for the next page. Other users' or missing template IDs return 404.

Each template stores its own exercise names, positions and target sets. Performed sets become the targets; exercises with no performed sets keep their existing targets. Later edits to the source workout leave the template unchanged.

Starting from a template creates a new workout and exercises together, with new IDs and `completed_at: null`. Target reps and weights appear under each exercise's `target_sets` in `GET /api/workouts/:workoutId`. Its `workout_sets` stays empty until sets are actually logged. A failed copy rolls back the whole operation. Do not automatically retry a start request after a lost response; check history first.

Deleting a template keeps original and previously started workouts, including their targets. The frontend Workouts screen provides template saving, browsing, reuse, confirmed deletion and target display.

## Workout progress

`GET /api/workouts/progress` requires `Authorization: Bearer <access_token>`.
No body or query parameters are needed. Client-supplied ownership and limits are
ignored. The route is read-only, returns `Cache-Control: no-store`, and returns:

```json
{
  "completed_workouts": [
    { "id": "<workout UUID>", "completed_at": "<ISO timestamp>" }
  ],
  "exercises": [
    {
      "name": "BENCHPRESS",
      "points": [
        { "workout_id": "<workout UUID>", "completed_at": "<ISO timestamp>", "max_weight": 45 }
      ]
    }
  ]
}
```

The backend reads all owned completed workouts, their exercises and performed
sets using independent primary-key pages (500 requested rows at a time, continuing
until an empty page). It does not use the 50-session history endpoint or embed a
potentially capped array of performed sets. Every page filters by the verified
owner and completion state. Maxima combine repeated instances of the same
uppercase exercise within one workout. Zero kg is valid; an exercise with no
performed sets has an empty points array. Template targets are never selected.
Workouts and points are ordered by completion timestamp, then workout UUID.

No SQL migration, new database privileges or dependency installation is required.
The existing workout schema and backend service-role SELECT privileges suffice.
The frontend counts the latest eight local Monday-to-Sunday weeks, including the
current week, using completion timestamps. The strength chart uses all completed
history; longer charts scroll horizontally. Refresh or refocus the screen after
editing history. Reads are not a transactional snapshot across concurrent edits;
refresh to retrieve the latest values. Large histories require additional
backend pages and may take longer; failures return an error, never partial totals.

For manual verification, start the configured backend and Expo frontend, log in,
and open **Dashboard → Workout Progress**. Compare completions around Sunday/
Monday with the device's local timezone. Verify an exercise across two completed
sessions, an unweighted set and a template-only exercise; targets must not appear
as performed weights. Test an account with more than 50 sessions, then use a
second account to confirm isolation. Exercise refresh, offline retry, logout and
expiry on web and native, including 390px/320px layouts. No live Supabase data was
used by automated tests.

## Workout history

`GET /api/workouts` requires `Authorization: Bearer <access_token>` and returns
only the verified user's most recent 50 sessions. It includes completed and
unfinished sessions; `completed_at: null` means the workout is still open.
The fixed order is `started_at DESC, id DESC`, so equal start timestamps have
a deterministic order. The limit is applied in the database after filtering and
ordering. Pagination is not implemented; query/body `user_id` and `limit` values
cannot override ownership or the limit.

Success is HTTP 200 with this envelope (example values):

```json
{
  "workouts": [
    {
      "id": "00000000-0000-0000-0000-000000000010",
      "started_at": "2026-11-20T12:00:00Z",
      "completed_at": null
    },
    {
      "id": "00000000-0000-0000-0000-000000000020",
      "started_at": "2026-11-19T12:00:00Z",
      "completed_at": "2026-11-19T13:00:00Z"
    }
  ]
}
```

An empty history returns `{ "workouts": [] }`. Only `id`, `started_at`, and
`completed_at` are selected. Retrieve exercises and sets separately through the
unchanged `GET /api/workouts/:workoutId` route, which returns an unwrapped object.

Missing/invalid/expired tokens return 401 before database access. Authentication
rate limits and service outages retain the existing 429/503 responses. Database
failures return 500 with `{ "error": "Unable to retrieve workout history." }`.
History responses use `Cache-Control: no-store`. No SQL migration is required.

### Short live verification (run manually)

Start the configured backend from the repository root in one terminal:

```sh
npm --prefix backend start
```

In PowerShell, use a valid access token from an existing test account's login:

```powershell
$api = 'http://localhost:3000'
$headers = @{ Authorization = 'Bearer <ACCESS_TOKEN>' }
$history = Invoke-RestMethod -Uri "$api/api/workouts" -Headers $headers
$history | ConvertTo-Json -Depth 5
if ($history.workouts.Count -gt 0) {
    $workoutId = $history.workouts[0].id
    Invoke-RestMethod -Uri "$api/api/workouts/$workoutId" -Headers $headers | ConvertTo-Json -Depth 10
}
curl.exe -i "$api/api/workouts"
```

Expect at most 50 summaries in descending start-time order (descending UUID for
ties), a normal detail object for an owned ID, and 401 for the final unauthenticated
request. Repeat history retrieval with a second account's token; each must see
only its own sessions. An account without workouts should receive an empty array.
These verification requests do not create or complete workouts.

Automated history tests mock the database and assert the selected columns,
verified-user filter, ordering clauses, fixed limit and JSON responses. Database
ordering itself is checked by the manual verification above.
## Validation and completion

- Exercise names accept words only with no whitespace or digits and punctuation, and are forced to uppercase.
- `exerciseOrder`, `setNumber` and `reps` must be whole numbers from 1 to 2147483647, sent as JSON numbers.
- `weight` must be a finite JSON number greater than or equal to zero(decimals allowed).
- Exercise orders are for a workout and set numbers are unique for an exercise.
- Each exercise and set must belong to the workout and user.

Sets `completed_at` save to the server's current time. Further exercise/set additions and repeated completion requests are rejected. Wait for pending saves before completing.

### Workout locking

Apply [sql/workout-lock.sql] in the Supabase SQL Editor after the workout tables have been created. The locking becomes active when this SQL has been applied.

Before adding an exercise or set, a database trigger locks the workout row and checks that it is open. The lock lasts until that save commits or rolls back. Completion waits for a save that already holds the lock.If completion gets the lock first, the later insert is rejected with 409 and `Workout is already completed.`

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
npm --prefix backend test -- tests/workouts.test.js tests/workoutAuth.test.js tests/workoutEditing.test.js tests/workoutCompletion.test.js
npm --prefix backend test -- tests/workoutTemplates.test.js
npm --prefix backend test
```

Automated tests mock Supabase. The main session flow was tested manually against Supabase. The schema is in [sql/workouts.sql], is already applied to the shared project. Do not rerun its table-creation statements there.

The new tests check the 409 response when completion happens between the initial lookup and insert.

On macOS, install the test tool in a temporary folder and run the database lock check:

```sh
npm install --prefix /private/tmp/grgf-lock-check --no-save --package-lock=false --no-audit --no-fund embedded-postgres@18.7.0-beta.19
node backend/tests/integration/workout-lock.mjs /private/tmp/grgf-lock-check
```

This creates a temporary local PostgreSQL database and checks saves, completion, rollbacks,
queued saves and independent workouts using separate connections. The database is stopped
and its test data removed afterwards. Run this check explicitly when changing the locking SQL.

## Template session names

Run [sql/workout-template-names.sql](sql/workout-template-names.sql) once in the
Supabase SQL editor for an existing database. New installations include the same
column and function in `workout-templates.sql`. The update can be applied repeatedly.

Starting from a template atomically snapshots its name into `workouts.template_name`.
History and detail responses include this optional value, alongside the session's
existing `started_at` timestamp. The UI shows the template name followed by the
date and time. Deleting a template does not change its past sessions' names.
Older unnamed sessions keep their original date-and-time labels.

The history/detail API also works before the schema update is applied; it then
returns the original fields and existing sessions remain available.

To check fresh installation, upgrade, repeat application, ownership, permissions
and name retention without changing the shared database:

```sh
npm install --prefix /private/tmp/grgf-template-sql-check --no-audit --no-fund @electric-sql/pglite
node backend/tests/integration/workout-template-names.mjs /private/tmp/grgf-template-sql-check
```
