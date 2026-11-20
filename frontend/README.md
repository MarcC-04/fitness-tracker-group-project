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
Dashboard links to Profile and an informational Workouts screen; workout logging
and history remain separate work. Profile loading and saving use the Express API.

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
