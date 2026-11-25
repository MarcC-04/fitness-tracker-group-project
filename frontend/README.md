# GetFitGetRich Frontend

The frontend uses React Native + Expo (SDK 57), including Expo Web.

See the [project setup guide](../README.md) for dependency installation, local API
configuration, startup, tests, and connection troubleshooting.

Run `npm run web -- --port 8081` from this directory after configuring
`EXPO_PUBLIC_API_URL=http://localhost:3000` in `.env.local` and starting the backend.

Run `npm test` from this directory for the authentication, Profile, Workout, Budget and Dashboard tests. They use
the existing TypeScript dependency and Node's test runner with mocked storage,
HTTP, lifecycle events and clocks. They do not contact Supabase or read environment
files. Device/browser smoke tests are still needed for real storage and navigation.

## Dashboard and protected navigation

Login opens Dashboard. Opening Home with a saved session waits for `/api/auth/me`
verification, then opens Dashboard without showing signup/login actions first.
Dashboard links to Profile, Workouts and Budget. Profile persistence and workout history/logging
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
workouts can be resumed and both ongoing and completed workouts can be corrected.
Selecting or starting a workout puts its ID in `/workouts?workoutId=<uuid>`.
Refresh reloads that session from Express. Use Workout history to return to the list.

The active view adds exercises, logs numeric reps/weight for individual sets,
and completes the workout. Exercise names accept ASCII letters only, e.g.
`BenchPress`; no spaces or digits. Reps are positive whole numbers. Weight is a
finite number >= 0 kg; use 0 for an unweighted set. Exercise and set positions
continue from the largest server-returned position; recorded data displays in
position order. Completed workouts keep their original completion time when corrected.

Workout and template requests go through Express, with the
current verified bearer token. The existing shared auth hook handles restoration,
foreground checks, expiry and logout. Account/workout scopes, stored-token checks
and cancelled requests prevent older responses from replacing current data.

Only one write runs at a time. Successful writes and uncertain/conflicting writes
are followed by a fresh read. Known exercise/set positions are reconciled so a
lost response does not automatically repeat a save. If that read also fails,
writes stay disabled until Reload workout succeeds. Inputs remain after failed
saves. Requests time out after ten seconds; no mutation is automatically retried.

Use Edit exercise or Edit set to open an inline form with current values. Save
updates the existing entry; Cancel makes no request. Only changed set fields are
sent, preserving an untouched weight or reps value changed elsewhere. One editor
opens at a time; finish or cancel it before another mutation. Reps, set numbers
and exercise orders are bounded by the database integer maximum (2147483647).
Completed workouts allow corrections, while adding new entries and completing
them again remain unavailable. Drafts and late responses are scoped to the login
and workout. On mobile, the form adjusts for the keyboard; real device checks
remain necessary in addition to mocked tests.

MVP limitations:
- Workout history is capped at 50; no history pagination, statistics or removal of exercises/sets.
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
7. Complete the workout. Addition/completion controls should disappear, with Edit
   exercise and Edit set still available. Correct reps or weight and rename an
   exercise, then reload and confirm the changes persisted and completion time stayed the same.
   Check Cancel makes no change, invalid/oversized reps and negative weight retain
   input, and repeated Save presses issue one PATCH. Check the inline forms at a
   narrow viewport and on a device with the keyboard open.
8. Block `*/api/workouts*` in DevTools. Check load-error retry and failed-save
   input preservation. Unblock and reload before retrying any uncertain save.
   For a lost Start response, inspect recent ongoing sessions before another start.
9. In two tabs, open the same ongoing workout. Add an exercise in one, then add
   from the stale tab. Its 409 should reload current entries and preserve unsaved
   input. Completion in another tab should reload into a completed view that allows corrections.
10. With requests delayed, log out, use Back/Forward, and sign in as another user.
    No prior account's history, forms or late completion messages should appear.
    An old account's workout URL should show not found for the second account.

The automated workout suite uses the real screen/hooks with mocked Express
responses, lifecycle, storage and clocks. It makes no live Supabase requests.

### Cancelling and deleting workouts

Open a session from Workouts. Ongoing sessions show **Cancel workout** and completed
ones show **Delete workout**. Both require confirmation and permanently remove that
session's exercises and sets, then return to history. **Keep workout** makes no change.
Saved templates remain available. Refresh progress graphs after deleting a completed
session. Removal is disabled during editing and pending requests.

Apply `backend/sql/workout-deletion.sql` before testing against Supabase. Test Keep
and Confirm on both an ongoing and completed test session, template reuse afterwards,
and a second account's inability to delete the first account's workout. A lost response
is checked with GET before retrying; if that check fails, Reload is required.

### Saved templates

Open Saved templates inside Workouts; it adds no route or extra navigation tab.
From an ongoing or completed workout with at least one exercise, enter a
Template name (1-100 characters) and choose Save template. The same signed-in
account can view its private templates on mobile and web through the backend.
Use View template to inspect targets and Load more templates for later pages of 50.

Start workout creates a new session with copied targets and no performed sets.
The next matching target prefills reps and weight, which remain editable. Only
Save set records a performed set. Without a matching target, reps stay blank and
the last recorded weight is suggested, or 0 kg when no sets have been recorded.
Template targets remain separate from the actual logged values.

Delete template opens an inline confirmation with Keep template and Confirm
delete template. Deletion keeps past workouts and copied session targets.
Changing or deleting a template refreshes the list from its first page.
Saving templates and starting workouts are never automatically retried after a
lost response. Check saved templates or history before trying again. If a
refresh fails or a template request is interrupted during session verification,
the UI offers explicit reload/refresh controls before further writes.

Apply `backend/sql/workout-templates.sql` before testing these controls. For live
checks, save and view a template, start from it, log one prefilled set, then delete
the template and confirm both workouts remain. Check a second account sees none
of the first account's templates. Confirm loading/errors, Keep/Cancel, narrow
layouts and mobile keyboards. Automated template tests use synthetic responses;
real browser/device and Supabase smoke checks are separate.

## Food budget

Dashboard > Budget opens the protected `/budget` route. Its weekly overview shows
actual purchase spending, current weekly target, remaining funds, over-budget
status and an accessible progress bar. An unset budget stays explicitly unset;
it is never displayed as a zero target. Zero is also a supported explicit budget.
The existing green theme, Button and TextField components are reused. Desktop
uses a content width up to 1440px, a wider purchase list and forms capped at
440px; narrow screens and larger font scales stack them. Mobile combines spending,
target and remaining balance in one green overview without duplicate cards. Confirmation is inline on both web and native, with no browser-only dialog.

Previous/next/Current week controls use Monday-Sunday calendar weeks. Current week is available only when viewing a different week. The selected
Monday is retained in `/budget?week=YYYY-MM-DD`, so a reload opens the same week.
The initial week uses the device's local date; all API week parameters are explicit.
Purchase dates are date-only strings, not local/UTC timestamps. Dates display
without timezone conversion; purchase inputs use a plain `YYYY-MM-DD` field for
consistent web/iOS/Android behavior without another date-picker dependency.

Users can add, edit and delete purchases, or change the weekly budget. A purchase
outside the selected week shows a notice and appears when its own week is opened.
Descriptions are trimmed and limited to 200 characters. Purchase amounts accept
0.00 through 21474836.47 euros; budgets accept 0.00 through 100000.00 euros. Inputs
accept a decimal point or comma and at most two fractional digits. Conversion to
integer cents uses decimal strings, not floating-point multiplication. Display is
consistently euro-prefixed, with grouping and two decimals. Native money fields
request decimal keyboards; scrolling and keyboard avoidance keep forms usable.

### Express integration and safety

- GET `/api/food-purchases/weekly?week=...` supplies all overview figures.
- GET `/api/food-purchases?week=...&limit=100&offset=...` loads purchase pages in API
  order, continuing until an empty page so a lower provider row cap cannot hide rows.
- POST `/api/food-purchases` creates, PATCH `/api/food-purchases/:id` edits and
  DELETE `/api/food-purchases/:id` removes a purchase. Bodies use `description`,
  integer `amount_cents` and `purchased_on`. Deletes require explicit confirmation.
- PUT `/api/profile` sends only `{ weekly_food_budget: <euros as a JSON number> }`.
  The backend's partial upsert preserves other profile fields. There is no second
  budget store and no change to the existing Profile screen.

The existing shared authentication hook still owns restoration, verification,
focus/foreground, expiry and logout. Budget requests use the current verified
bearer token, check stored session identity before and after I/O, and time out
after ten seconds. Session/week scopes abort obsolete requests; old data and
form drafts are hidden immediately on account changes or logout. Repeated presses
cannot issue a second write while one is pending. Financial data is not persisted
in a separate frontend cache.

Success appears only after a valid successful backend response. Confirmed writes
refresh both purchases and totals; failed inputs are retained. Uncertain writes
reload server state before another attempt, without automatically repeating a
POST. A lost creation response can still mean the purchase was recorded: inspect
the refreshed list before adding again. If refreshing fails, writes stay blocked
until Refresh budget or Retry loading budget succeeds. The usual Refresh action
is a quiet text control; failed loads expose a clearly labelled retry button. HTTP 401 delegates to shared auth verification,
with bounded retries; other API errors offer feedback and manual recovery.

MVP limits: past/future weeks compare against the **current** Profile budget,
not a saved historical target. The UI explicitly describes the target as repeating
every week and compares past weeks against the currently configured target. There is no currency conversion, receipt upload,
food catalogue association or automatic allocation from food consumed. The
backend summary/list reads are not a frozen snapshot during concurrent edits;
refresh after changes in another tab. Unsaved forms are local to this mounted
screen and are not retained across reload or logout. Untouched purchase dates
follow the selected week; explicitly entered dates and other unsaved add-form
values survive week changes within the same login. Editing another week starts
a fresh form.

### Manual Expo Web verification

With the existing backend environment and migration already configured, start two
terminals from the repository root. These manual checks use real test-account data;
the automated tests and local browser review use synthetic responses only.

```powershell
npm --prefix backend start
```

Ensure `frontend/.env.local` contains the existing
`EXPO_PUBLIC_API_URL=http://localhost:3000`, preserving any other settings, then:

```powershell
npm --prefix frontend run web -- --port 8081
```

1. Open `http://localhost:8081`, log in and choose Dashboard > Budget. Confirm the
   selected week/dates, purchase order and overview match the API. Open `/budget`
   while logged out and confirm login protection.
2. For an empty test account, verify the empty purchase state and unset budget.
   Set a weekly budget of 60 euros; inspect PUT `/api/profile` and confirm it sends
   only `weekly_food_budget: 60`. Confirm other saved Profile details still exist.
3. Add `Test coffee` at `0.10` and `Test snack` at `0,20` with dates in the selected
   week. Confirm integer payloads 10 and 20, and spending increases by exactly 0.30.
   Refresh the page and leave/return through Dashboard: both records must persist.
4. Edit an amount and description; confirm PATCH and updated totals. Change the
   purchase date into the previous week; inspect both weeks and their totals.
   Use Previous week/Next week/Current week and refresh a past-week URL.
5. Delete a test purchase: first cancel, then confirm. Only confirmation sends a
   DELETE. Confirm the list and total update immediately after the response.
6. Record enough spending to exceed the budget. Check the over-budget label,
   negative remaining value, amount over target and full progress bar. Set an
   explicit zero target and verify it is distinct from an unset budget.
7. Try blank description, `1.005`, negative amounts and `2026-02-30`. Confirm inline
   validation sends no write. Test a long description and a narrow 320px viewport;
   check wrapping, no horizontal overflow and usable controls at enlarged text.
8. Throttle networking and double-press Save: expect one write. Block food-purchase
   requests in DevTools to exercise errors, retained input and Refresh budget.
   Block only GETs after a successful save: further writes must wait for recovery.
9. Delay a read/save, log out, then use Back/Forward or log into another account.
   No earlier purchase, budget or unsaved draft should appear. Check foreground
   verification and expiry. Check Dashboard, Profile and Workouts still work.
10. Remove only the test purchases created for these checks and restore the test
    account's original budget if changed.

### Physical iOS/Android verification

Use Expo Go compatible with this project's SDK 57, or the team's existing compatible
development build. No new application dependencies are needed. Phone and computer
must be on the same private Wi-Fi network; `localhost` on the phone is the phone.

1. Find the computer's LAN IPv4 address (`ipconfig` on Windows). Start the existing
   backend with `npm --prefix backend start`. Open
   `http://<COMPUTER_LAN_IP>:3000/api/health` in the phone browser to check reachability.
   If blocked, check the network and allow the Node/backend and Metro ports on the
   computer's private-network firewall. No Supabase key belongs in the frontend.
2. Stop the web Expo server, then set the API URL for this terminal and start LAN
   Metro (replace the example IP; this does not edit `.env.local`):

   ```powershell
   $env:EXPO_PUBLIC_API_URL = 'http://192.168.1.10:3000'
   npm --prefix frontend start -- --lan --port 8081
   ```

3. Open the QR code in the compatible Expo Go app (iOS Camera or Android scanner)
   or use the team's configured development-build flow. Log in and open Budget.
4. Repeat add/edit/delete, budget changes, previous weeks, refresh/reopen and
   logout/account isolation. Check decimal-comma input, entering date hyphens,
   scrolling with the keyboard open, touch controls, inline deletion confirmation,
   increased system text size and background/foreground authentication.
5. Native apps do not use browser CORS; the existing backend CORS configuration
   needs no change for native fetch. LAN addressing/firewall and the installed
   Expo/runtime version still need real-device verification. A Metro tunnel alone
   does not make a backend running at localhost reachable from the phone.
6. When finished, clear the terminal-only API override and restart Expo for web:

   ```powershell
   Remove-Item Env:EXPO_PUBLIC_API_URL -ErrorAction SilentlyContinue
   npm --prefix frontend run web -- --port 8081
   ```

Validation includes the complete Node frontend suite and TypeScript. A local
headless Chrome review of the compiled Expo Web screen checked 1440px, 390px and
320px layouts, long descriptions, and create/edit/confirmed-delete/budget-update
interactions with synthetic API data, with no runtime errors or horizontal overflow.
Physical-device keyboard/scrolling and real backend integration remain manual.
The existing lint command still requires an ESLint configuration; no packages or
lint configuration were added for this feature.


## Dashboard overview

Dashboard is a read-only overview using the existing green theme, compact
BudgetOverview, shared Button/SessionStatus and useAuthenticatedSession. It
shows the stored display name, fitness goal and level, an actual weekly food
spending summary, recent sessions, latest completion in recent history and a
start/resume entry point. Profile, Food Budget and Workouts actions open the
existing screens. Start workout opens the existing logging screen; creating a
workout remains an explicit action there. No dashboard interaction writes data.

Data sources (verified bearer token, Express only):
- GET `/api/profile`: `id`, `display_name`, `goal`, `level`; foreign IDs are rejected.
- GET `/api/food-purchases/weekly?week=YYYY-MM-DD`: existing validated integer-cent
  summary, with the explicit local Monday. No purchase list or food logging calls.
- GET `/api/workouts`: existing useWorkouts hook and validated session summaries.

Profile and budget reads reuse budgetRequest, including stored-session checks,
ten-second timeouts and cancellation. Each section has independent loading,
error and retry state. Session ownership includes user, token and login generation;
obsolete responses cannot populate a replacement account. Shared verification
handles 401s with bounded retries. Temporary service errors preserve credentials.
Returning from another screen or foregrounding re-verifies and reloads the data.
The local calendar week also advances at midnight while Dashboard stays open.

Workout counts use local completion dates in Monday-Sunday weeks, ignoring future
completions. The history endpoint returns at most 50 sessions, ordered by start
time. At the cap, the weekly count is a lower bound (`N+`), and latest completion
and ongoing workouts are explicitly scoped to recent history. There is no lifetime
total, inferred streak, calorie or macro statistic. No workout details are fetched
until the user opens one. Budget targets repeat weekly and use the currently
configured target, as on the Budget screen.

### Manual Expo Web checks

1. Start the configured backend with `cd backend` then `npm run dev`. In another
   terminal use `cd frontend` then `npm run web -- --port 8081`. Confirm the existing
   `EXPO_PUBLIC_API_URL` points at your backend. Open `http://localhost:8081`.
2. Log in and check the saved display name, goal and level against Profile.
   An incomplete account should show a neutral welcome and helpful Profile prompts.
3. In DevTools Network, confirm one GET per section after verification, bearer
   headers, an explicit Monday on `/weekly`, and no food consumption API requests.
4. Set a budget and add purchases in Food Budget, return to Dashboard, and compare
   the target, spending, remaining balance and usage bar. Check unset, zero,
   exactly spent and overspent states using test-account data.
5. Open Workouts, start and complete a session, then return. Confirm weekly count,
   latest completion, recent session details and Resume workout for an ongoing
   session. Dashboard Start workout should open the existing Workouts screen.
6. Check a desktop viewport (1280-1440px), 390px and 320px widths, and increased
   browser text/zoom. Cards should stack, all actions remain reachable, text wrap,
   and the document should have no horizontal overflow. Check keyboard focus and
   Enter/Space activation for actions and recent session cards.
7. Block just one data endpoint in DevTools and reload: the other sections should
   still work. Unblock it and use that section's retry. Stop/restart the backend
   after verification to check temporary failures without clearing the login.
8. Log out with slow pending requests, then log in as another account. Confirm no
   previous name, money or workout appears. Check browser Back/Forward and direct
   `/dashboard` entry after logout. Return from Budget/Profile to verify refresh.

`npm test`, `npx tsc --noEmit` and `git diff --check` cover automated regressions.
The tests mock storage, navigation, HTTP and clocks; layout branch checks do not
replace browser visual inspection. Native iPhone smoke testing remains blocked by
the existing Expo Go SDK mismatch; no Expo/dependency upgrade is included.


Dashboard implementation validation: all 355 frontend tests pass (including 43
Dashboard tests), TypeScript and `git diff --check` pass. An isolated headless
Chrome smoke check with mocked API responses rendered Expo Web at 1440px, 390px
and 320px without horizontal overflow or runtime exceptions, and verified over-
budget and unset-budget states. These checks used no live account data. The
repository's lint command currently stops because ESLint is not configured;
automatic installation/configuration was declined to preserve dependency scope.
