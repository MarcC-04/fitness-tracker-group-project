# Backend tests

From `backend`, run:

```sh
npm test
```

The default Vitest configuration loads `tests/setup.js` before each test file.
It mocks the Supabase SDK and replaces configured credentials with dummy values.
It replaces `src/supabase.js` with a mock, so the real Supabase client is never
initialized. No environment file, Supabase credentials, tables, or test user are needed.
External `fetch` calls are blocked; Supertest still uses local HTTP to exercise Express.

Each test supplies its own database or authentication response. Fixtures exist only in memory:
there are no real database inserts, deletes, or cleanup hooks. Tests can run independently.
These tests verify route behaviour and query arguments, not the live schema or RLS.

Keep ordinary tests mocked. Any future live-database tests must use a separate,
explicitly selected integration configuration, require an isolated test project,
and clean up only records created by that run. Never point them at the shared project
or include them in the default `npm test` suite.

Authentication coverage includes validation, provider errors, local-session logout,
verified identity, client configuration and concurrent user isolation. See ../AUTH.md.
Profile coverage includes authenticated reads and updates, input validation,
verified-user isolation, missing rows, and generic database errors.
