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

Food-log coverage includes authentication failures on all three endpoints,
verified ownership for inserts and filters, forged body/query user IDs,
concurrent users' isolated creates/reads/totals, date boundaries, joined food
responses, nutrient scaling and rounding, empty days, database-error envelopes,
private-response cache headers and Expo Web preflight. These tests never contact
the configured Supabase project; live schema/foreign-key/RLS checks are separate.

Food-purchase coverage includes CRUD, verified ownership and cross-user isolation,
calendar dates/Monday-Sunday weeks, paginated history, complete weekly totals,
cent arithmetic, current Profile budget conversion/unset budgets, validation and
sanitized database failures. See ../FOOD_PURCHASES.md for migration and manual checks.
