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
