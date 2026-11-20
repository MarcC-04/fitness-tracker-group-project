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
Dashboard links to Profile and an informational Workouts screen; workout logging,
history, and profile persistence are separate work.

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
