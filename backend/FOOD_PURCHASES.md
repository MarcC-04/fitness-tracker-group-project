# Food purchases and weekly spending

Purchases represent money actually paid, independently of foods eaten. The food
catalogue, food logs and nutrient calculations are unchanged. Manual descriptions
are sufficient; no catalogue entry, consumed portion or inventory is required.

## Setup and authentication

Before deploying these routes, review and apply [sql/food-purchases.sql](sql/food-purchases.sql)
once in the Supabase SQL Editor. It creates only `public.food_purchases` and its
index; no existing records or tables are changed. It uses the same backend-only
service-role grants and RLS convention as the workout tables. No client RLS
policies are created: use Express, not the Supabase Data API, from the frontend.
The backend continues to use its existing environment configuration.

All endpoints require `Authorization: Bearer <access_token>`, verified by the
existing `requireAuth` middleware. Ownership comes exclusively from that verified
user. Body/query `user_id`, `id` and other unsupported fields cannot override it.
Every purchase read/update/delete filters by that user; updates and deletes use
one filtered database mutation, with no separate ownership check/write window.
Responses, including authentication failures, use `Cache-Control: no-store`.

## Contract

Base URL: `http://localhost:3000`.

| Method | Path | Body / query | Success |
| --- | --- | --- | --- |
| POST | `/api/food-purchases` | All three fields below | 201: `{ "purchase": { ... } }` |
| GET | `/api/food-purchases` | Optional `week`, `limit`, `offset` | 200: `{ "purchases": [...], "limit": 50, "offset": 0 }` |
| PATCH | `/api/food-purchases/:purchaseId` | One or more of the three fields | 200: `{ "purchase": { ... } }` |
| DELETE | `/api/food-purchases/:purchaseId` | None | 200: `{ "purchase": { ... } }` containing the deleted record |
| GET | `/api/food-purchases/weekly` | Optional `week` | 200: weekly spending/budget summary |

Purchase IDs must be UUIDs returned by the API. POST requires:

```json
{
  "description": "Weekly groceries",
  "amount_cents": 1234,
  "purchased_on": "2026-11-20"
}
```

- `description`: trimmed, nonempty string, at most 200 characters.
- `amount_cents`: JSON integer, 0 through 2147483647 (PostgreSQL integer range).
  For example, 12.34 currency units is **1234 cents**, never `12.34` or `"1234"`.
  Zero-cost purchases are allowed. Negative amounts/refunds are not supported.
- `purchased_on`: real calendar date, exactly `YYYY-MM-DD`, years 0001-9999.
  Timestamp strings are rejected. Purchase dates have no time or timezone;
  clients should send the user's chosen calendar date without converting it to UTC.

POST, PATCH and DELETE return the same purchase shape:

```json
{
  "purchase": {
    "id": "10000000-0000-0000-0000-000000000001",
    "description": "Weekly groceries",
    "amount_cents": 1234,
    "purchased_on": "2026-11-20"
  }
}
```

PATCH is partial: `{ "amount_cents": 999 }` preserves the description and date.
Changing the date moves its spending into the corresponding week. Deleting a
purchase removes it from spending totals. Missing and other users' IDs both
return the same 404, so ownership is not disclosed.

### History and selected weeks

History uses `purchased_on DESC, id DESC` for deterministic ordering. `limit`
defaults to 50 and accepts 1-100; `offset` defaults to 0 and accepts integers up to
2147483547. Request subsequent pages by advancing offset by the returned number
of purchases, until an empty page. This also handles a lower Supabase row cap.
Concurrent edits may change offset pagination; refresh the list after a mutation.
An empty history returns `{ "purchases": [], "limit": 50, "offset": 0 }`.

`GET /api/food-purchases?week=2026-11-20` restricts history to Monday 2026-11-16
through Sunday 2026-11-22, inclusive, and adds `week_start` and `week_end` to the
response. Any date in the requested week is accepted, including a Sunday.
Omitting `week` on history retrieves all dates, subject to pagination.
Weeks spanning months, years or daylight-saving transitions use the same rules.
A week extending beyond supported calendar years is rejected with 400.

### Weekly budget summary

`GET /api/food-purchases/weekly?week=2026-11-20`:

```json
{
  "week_start": "2026-11-16",
  "week_end": "2026-11-22",
  "weekly_budget_cents": 6000,
  "total_spent_cents": 6501,
  "remaining_budget_cents": -501,
  "over_budget": true
}
```

Omitting `week` here selects the current **UTC** calendar week. Pass a date
explicitly when the frontend needs the user's local current week or a past week.
Totals use all purchases for that user/week, reading every database result page;
there is no 50/100/1000-purchase truncation of the summary. A failed page returns
500, never a partial total. No food log or estimated consumption cost contributes.

The budget comes from existing `profiles.weekly_food_budget` in currency units,
converted to cents by rounding to the nearest cent (half up). It is not duplicated
in the new table. An absent profile/null budget returns `weekly_budget_cents`,
`remaining_budget_cents` and `over_budget` as `null`; spending still totals normally.
An explicit zero budget is set, not null. Empty weeks spend zero, and spending
exactly the budget is not over budget.

MVP limits: one currency matching the Profile budget; no exchange conversion,
historical budget snapshots, receipts, refunds, portion allocation or inventory.
Previous weeks compare their actual purchases with the **current** Profile budget.
Summary reads are not a transactionally frozen snapshot during concurrent edits;
refresh after changes. No automatic retry/idempotency key for POST: if its response
is lost, inspect history before resubmitting a purchase.

A future migration can add an optional `food_id` foreign key to `foods` without
changing manual purchases or their paid amount/description. There is deliberately
no catalogue coupling or modification of Ryan's tables in this migration.

## Errors

Errors are JSON `{ "error": "..." }`:

| Status | Meaning |
| --- | --- |
| 400 | Invalid body, description, cents, date, week, pagination or UUID |
| 401 | Missing, malformed, invalid or expired bearer token |
| 404 | Purchase missing or owned by somebody else |
| 413 | JSON body exceeds Express's existing size limit |
| 429 / 503 | Existing authentication rate limit / service outage |
| 500 | Database failure: `Could not access food purchases. Please try again later.` |

Database/provider diagnostics are not exposed. Malformed JSON receives the
existing sanitized `Invalid JSON request body.` response on this new route.

## Tests

```powershell
npm --prefix backend test
```

Tests use the existing mocked Supabase/authentication setup and a stateful
in-memory query builder. They exercise Express, field validation, query filters,
CRUD effects, cross-user isolation, week/date ordering, exact arithmetic, summary
paging and database failures. They never access Supabase. The SQL constraints,
grants and real PostgREST behavior require the manual verification below.

## Manual verification after migration (not run by Codex)

1. Review and apply `backend/sql/food-purchases.sql` once. Confirm the new table,
   Auth-user foreign key, nonnegative integer cents constraint, finite date range,
   user/date index, RLS and backend-only grants. Do not rerun table creation on an
   already migrated database. No other migration or Supabase setting is required.
2. Start the configured backend in one terminal:

   ```powershell
   npm --prefix backend start
   ```

3. In another PowerShell terminal, use a test account's existing valid login token.
   These requests deliberately create, edit and remove only the test purchase.
   The Profile call below optionally sets that test account's budget to 60; omit
   it to preserve an existing budget and adjust expected summary values.

   ```powershell
   $api = 'http://localhost:3000'
   $headers = @{ Authorization = 'Bearer <ACCOUNT_A_ACCESS_TOKEN>' }
   $json = 'application/json'
   Invoke-RestMethod -Method Put -Uri "$api/api/profile" -Headers $headers -ContentType $json -Body '{"weekly_food_budget":60}'
   $saved = Invoke-RestMethod -Method Post -Uri "$api/api/food-purchases" -Headers $headers -ContentType $json -Body '{"description":"MVP purchase check","amount_cents":1234,"purchased_on":"2026-11-20"}'
   $purchaseId = $saved.purchase.id
   Invoke-RestMethod -Uri "$api/api/food-purchases?week=2026-11-20" -Headers $headers | ConvertTo-Json -Depth 5
   Invoke-RestMethod -Uri "$api/api/food-purchases/weekly?week=2026-11-20" -Headers $headers
   Invoke-RestMethod -Method Patch -Uri "$api/api/food-purchases/$purchaseId" -Headers $headers -ContentType $json -Body '{"amount_cents":6501}'
   Invoke-RestMethod -Uri "$api/api/food-purchases/weekly?week=2026-11-20" -Headers $headers
   ```

   If no other purchases exist that week, expect totals 1234 then 6501, budget
   6000, then remaining -501 and `over_budget: true`. Otherwise add existing totals.
4. Before deleting, try reading history/summary and PATCH/DELETE of `$purchaseId`
   with a second account's token. Its history/totals must exclude account A's
   purchase, and its PATCH/DELETE must return 404 without changing the row.
   Forged `user_id` values in bodies/queries must not alter ownership.
5. Move the test purchase to the previous week, verify both summaries, then remove
   it using account A and confirm it disappears:

   ```powershell
   Invoke-RestMethod -Method Patch -Uri "$api/api/food-purchases/$purchaseId" -Headers $headers -ContentType $json -Body '{"purchased_on":"2026-11-15"}'
   Invoke-RestMethod -Uri "$api/api/food-purchases/weekly?week=2026-11-15" -Headers $headers
   Invoke-RestMethod -Uri "$api/api/food-purchases/weekly?week=2026-11-20" -Headers $headers
   Invoke-RestMethod -Method Delete -Uri "$api/api/food-purchases/$purchaseId" -Headers $headers
   Invoke-RestMethod -Uri "$api/api/food-purchases/weekly?week=2026-11-15" -Headers $headers
   curl.exe -i "$api/api/food-purchases"
   ```

   The last request must return JSON 401. A repeated DELETE must return 404.
6. With valid auth, try `amount_cents: 12.34`, a blank description and
   `purchased_on: "2026-02-30"`; expect 400. Check an empty account/week, null budget
   and zero budget. Confirm direct anon/authenticated Data API access is denied.
   Restore the test account's original budget if changed in step 3.
