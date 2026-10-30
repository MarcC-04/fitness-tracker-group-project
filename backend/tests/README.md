# Backend tests

From `backend`, run:

```sh
npm test
```

The default Vitest configuration loads `tests/setup.js` before each test file.
It replaces `src/supabase.js` with a mock, so the real Supabase client is never
initialized. No environment file, Supabase credentials, tables, or test user are needed.
External `fetch` calls are blocked; Supertest still uses local HTTP to exercise Express.

Each test supplies its own database response. Fixtures exist only in memory:
there are no real database inserts, deletes, or cleanup hooks. Tests can run independently.
These tests verify route behaviour and query arguments, not the live schema or RLS.

Keep ordinary tests mocked. Any future live-database tests must use a separate,
explicitly selected integration configuration, require an isolated test project,
and clean up only records created by that run. Never point them at the shared project
or include them in the default `npm test` suite.
