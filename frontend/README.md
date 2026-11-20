# GetFitGetRich Frontend

The frontend uses React Native + Expo (SDK 57), including Expo Web.

See the [project setup guide](../README.md) for dependency installation, local API
configuration, startup, tests, and connection troubleshooting.

Run `npm run web -- --port 8081` from this directory after configuring
`EXPO_PUBLIC_API_URL=http://localhost:3000` in `.env.local` and starting the backend.

Run `npm test` from this directory for the focused authentication tests. They use
the existing TypeScript dependency and Node's test runner with mocked storage,
HTTP, lifecycle events and clocks. They do not contact Supabase or read environment
files. Device/browser smoke tests are still needed for real storage and navigation.

## Dashboard and protected navigation

Login opens Dashboard. Opening Home with a saved session waits for `/api/auth/me`
verification, then opens Dashboard without showing signup/login actions first.
Dashboard links to Profile and Workouts. Profile persistence and workout history/logging
use the existing Express APIs.

`src/hooks/useAuthenticatedSession.ts` shares the original Profile verification,
focus/foreground checks, timeout, expiry, retry and conditional logout handling.
Protected screens hide their contents on blur and verify again on return, including
history navigation after logout. A session-clear notification also invalidates the
active screen if logout finishes after navigating away. Sessions still require login again at token expiry;
token renewal is not part of this feature.

After adding routes, start Expo to regenerate ignored `.expo/types/router.d.ts`
before running `npx tsc --noEmit`. No manual edits to generated route types are needed.

Manual smoke checks still required: web reload on Home/Dashboard/Profile, browser
Back/Forward and app Back after logout, switching Profile/Dashboard, native
background/foreground and storage restoration. Automated tests mock navigation and
storage rather than running an actual browser/native navigator.

## Profile persistence

Profile loads after authentication verification through `GET /api/profile` and
saves its existing goal, fitness level, age, height and weight fields through
`PUT /api/profile`. Both send the bearer token; there is no direct Supabase access.
Null fields appear empty. The five visible fields remain required when saving.
Age is a whole number from 13-100, height is 50-300 cm, and weight is 20-500 kg.
Other supported profile fields are not edited or sent by this form.

The form waits for a confirmed response before showing success, preserves edits
on failed saves, and offers retry after load failures. Same-session foreground
checks preserve unsaved drafts; saved profiles reload on return. Requests time out
after ten seconds and are cancelled when their authenticated session changes.
Responses from older logins or a different profile ID cannot populate the form.

Manual browser checks (with the backend running and your test account):
1. Open Profile after login; confirm saved values and blank fields for unset data.
2. Edit and save all five fields; inspect the PUT payload for JSON numbers and
   confirm that success appears only after HTTP 200.
3. Return to Dashboard and Profile, then refresh Profile; confirm saved values.
4. Try fractional age and out-of-range height/weight; confirm validation blocks PUT.
5. Stop the backend during initial loading; confirm retry works after restarting it.
6. Stop the backend after editing; attempt Save, confirm edits remain, then restart
   and save successfully. Foregrounding/re-verifying should also preserve the draft.
7. Log out and use browser Back/Forward; confirm Profile stays protected. Log in
   with a second account and confirm the previous account's values do not appear.

Automated tests use mocked Express responses and storage and perform no live writes.

## Workout logging and history

Dashboard > Workouts opens the latest 50 session summaries in API order, with
local date/time and ongoing/completed labels. History can be refreshed; ongoing
workouts can be resumed and completed workouts viewed without edit controls.
Selecting or starting a workout puts its ID in `/workouts?workoutId=<uuid>`.
Refresh reloads that session from Express. Use Workout history to return to the list.

The active view adds exercises, logs numeric reps/weight for individual sets,
and completes the workout. Exercise names accept ASCII letters only, e.g.
`BenchPress`; no spaces or digits. Reps are positive whole numbers. Weight is a
finite number >= 0 kg; use 0 for an unweighted set. Exercise and set positions
continue from the largest server-returned position; recorded data displays in
position order. Completed workouts are read-only.

All six existing workout endpoint types are used through Express, with the
current verified bearer token. The existing shared auth hook handles restoration,
foreground checks, expiry and logout. Account/workout scopes, stored-token checks
and cancelled requests prevent older responses from replacing current data.

Only one write runs at a time. Successful writes and uncertain/conflicting writes
are followed by a fresh read. Known exercise/set positions are reconciled so a
lost response does not automatically repeat a save. If that read also fails,
writes stay disabled until Reload workout succeeds. Inputs remain after failed
saves. Requests time out after ten seconds; no mutation is automatically retried.

MVP limitations:
- History is capped at 50; no pagination, statistics, templates or editing/deleting.
- The backend has no idempotency key for starting a workout. If the start response
  is lost, recent history is refreshed and the UI asks the user to check ongoing
  sessions before starting another. A delayed server commit cannot be ruled out.
- Unsaved form text is local to the current mounted screen; refresh restores
  recorded server data. Cancelling a request cannot undo a server-side commit.

### Workout browser smoke checks

Start the configured backend and Expo Web without installing anything:

```sh
npm --prefix backend start
npm --prefix frontend run web -- --port 8081
```

Run these in separate terminals. Use your existing test accounts, then:
1. Log in and open Dashboard > Workouts. Verify existing dates/statuses, the
   50-session notice and the empty-state message for an account without sessions.
2. Click Start workout once. Check POST /api/workouts returns 201 and the URL
   receives the returned workout ID. Reload the page; it should remain ongoing.
3. Enter `Bench Press` and try Add exercise: validation should block the request.
   Enter `BenchPress`, add it, then add `Squat`; check ordering and uppercase names.
4. Log 10 reps at 40 kg, then a second set at 42.5 kg. Try 0 kg for an unweighted
   set. Fractional/zero reps and negative/blank weight should be blocked.
5. Throttle requests in DevTools and press a save button repeatedly. It should
   disable during saving and issue one write. Input clears only when saved.
6. Use Workout history, resume the ongoing session, then refresh. Recorded
   exercises and sets should remain. Log out/in and resume it from history.
7. Complete the workout. Wait for confirmation; exercise/set/completion controls
   should disappear. Return to history, open View details and confirm read-only data.
8. Block `*/api/workouts*` in DevTools. Check load-error retry and failed-save
   input preservation. Unblock and reload before retrying any uncertain save.
   For a lost Start response, inspect recent ongoing sessions before another start.
9. In two tabs, open the same ongoing workout. Add an exercise in one, then add
   from the stale tab. Its 409 should reload current entries and preserve unsaved
   input. Completion in another tab should likewise reload into read-only mode.
10. With requests delayed, log out, use Back/Forward, and sign in as another user.
    No prior account's history, forms or late completion messages should appear.
    An old account's workout URL should show not found for the second account.

The automated workout suite uses the real screen/hooks with mocked Express
responses, lifecycle, storage and clocks. It makes no live Supabase requests.
