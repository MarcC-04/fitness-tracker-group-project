# US2: Backend login/logout

Run the backend from the backend directory. Copy .env.example to .env if needed,
or add only missing settings to an existing .env:

- SUPABASE_URL: the project's Supabase URL.
- SUPABASE_PUBLISHABLE_KEY: the project's publishable key, used for login and token verification.
- SUPABASE_SECRET_KEY: backend only, used for existing database access and admin session revocation.

All three must refer to the same Supabase project. Never put the secret key in an
EXPO_PUBLIC_ variable, source code, requests or frontend bundles. No dependencies,
database tables or real test users need to be added for the automated tests.

## API contract

Use JSON and the existing EXPO_PUBLIC_API_URL base URL.

### POST /api/auth/register

Body: an object with string `email` and `password` fields.

Email whitespace is trimmed; the password is passed unchanged and must be at
least 8 characters long. Supabase may enforce additional password requirements.

An accepted request returns 202 with a generic message. Email confirmation may
be required before login. This response does not reveal whether an account
already exists and does not log the user in.

Invalid input returns 400, rate limits return 429, and authentication service
failures return 503.

### POST /api/auth/login

Body: an object with string email and password fields.
Email whitespace is trimmed; passwords are passed unchanged.
Successful response: 200 with:

    {
      "user": { "id": "<Supabase Auth UUID>", "email": "<email>" },
      "session": {
        "access_token": "<access token>",
        "refresh_token": "<refresh token>",
        "token_type": "bearer",
        "expires_in": 3600,
        "expires_at": 2000000000
      }
    }

The example expiry values are illustrative; use the returned values.
No extra user metadata or provider tokens are returned.
Invalid request fields or malformed JSON return 400. Invalid credentials,
unconfirmed email and banned users return the same generic 401 response, so the
endpoint does not reveal whether an account exists.

### GET /api/auth/me

Send Authorization: Bearer <access token>.
Returns 200 with user: { id, email }, obtained from Supabase Auth verification.
No user_id parameter is used. Missing, malformed, invalid or expired bearer
tokens return 401.

### POST /api/auth/logout

Send Authorization: Bearer <access token>. No body is required.
The middleware first verifies the bearer token. The backend then calls
auth.admin.signOut(accessToken, "local") on a separate server-only client.
Success returns 204 with no response body. A body-supplied user_id or scope
cannot change which session is revoked. Missing/invalid tokens return 401.

Provider rate limits return 429; provider/configuration/network failures return
a generic 503. Authentication responses use Cache-Control: no-store.
Passwords, tokens, keys and provider diagnostics are not logged.

Supabase logout revokes the session's refresh capability; existing access tokens
can remain valid until expiry. The frontend must clear its own stored session on
successful logout. This feature does not promise immediate access-token
invalidation or add a token blacklist.

## Profile API (US4)

### GET /api/profile

Send `Authorization: Bearer <access_token>`. Returns 200 with
`{ "profile": { ... } }`, containing the verified user's `id`, `email`,
`display_name`, `height_cm`, `weight_kg`, `daily_calorie_goal`,
`weekly_food_budget`, `goal`, `level`, and `age`.

Unset profile fields are `null`, including the new fitness fields on existing
profiles. A user without a profile row also receives 200 with nullable profile
fields. Identity always comes from the verified token; query parameters cannot
select another user's profile.

### PUT /api/profile

Send the same authorization header and a JSON object containing at least one of:

| Field | Accepted value |
| --- | --- |
| `display_name` | Non-empty string, trimmed, at most 50 characters |
| `height_cm` | Number from 50 through 300 |
| `weight_kg` | Number from 20 through 500 |
| `daily_calorie_goal` | Whole number from 500 through 10000 |
| `weekly_food_budget` | Number from 0 through 100000 |
| `goal` | Exactly `Lose weight`, `Build muscle`, or `Get fitter` |
| `level` | Exactly `Beginner`, `Intermediate`, or `Advanced` |
| `age` | Whole number from 13 through 100 |

`goal` and `level` use the existing frontend state names and option labels.
Frontend `height` and `weight` map to `height_cm` and `weight_kg`.
Convert numeric text inputs to JSON numbers; age must be a whole number even
though the current frontend's generic numeric check also accepts fractions.
The existing height/weight API ranges are preserved.

Updates may contain only the fields being changed. Omitted fields on existing
rows are preserved. Unknown fields are ignored, and body `id`, `user_id`, or
`email` cannot change the verified identity. Explicit `null` values are rejected;
omit fields that have not been filled in. The route upserts a profile for new users.

For example, send this JSON to `PUT /api/profile`:

```json
{
  "display_name": "Sean",
  "height_cm": 180,
  "weight_kg": 75,
  "goal": "Build muscle",
  "level": "Beginner",
  "age": 25
}
```

A successful PUT and subsequent GET return the same envelope, for example:

```json
{
  "profile": {
    "id": "<verified-user-uuid>",
    "email": "sean@example.com",
    "display_name": "Sean",
    "height_cm": 180,
    "weight_kg": 75,
    "daily_calorie_goal": null,
    "weekly_food_budget": null,
    "goal": "Build muscle",
    "level": "Beginner",
    "age": 25
  }
}
```

Invalid fields or requests without a supported field return 400 with a JSON
`error`, e.g. `{"error":"age must be a whole number between 13 and 100."}`.
Missing/invalid/expired tokens return 401. Authentication service failures retain
their existing 429/503 handling. Database errors and unexpected database exceptions
return 500 with `{"error":"Could not access the profile. Please try again later."}`.
Profile responses use `Cache-Control: no-store`.

### Database setup for US4

The existing `public.profiles` table must already have `id`, `display_name`,
`height_cm`, `weight_kg`, `daily_calorie_goal`, `weekly_food_budget`, and
`updated_at`. Its `id` must match the Supabase Auth UUID and support the existing
upsert on that primary key. The repository has no base profile-table creation
script; verify that prerequisite in the intended project before applying this change.

Review and manually apply [sql/profile-fitness-fields.sql](sql/profile-fitness-fields.sql)
once in the Supabase SQL Editor, using the table owner/admin role, before deploying
the updated API. Do not run the unrelated workout table-creation scripts.

The migration adds nullable `goal`, `level`, and `age` columns with matching
value constraints. It preserves existing records and columns, adds no defaults or
backfill, and leaves current permissions/RLS unchanged. It also requests a PostgREST
schema-cache reload. It is a one-time migration; a second application will report
duplicate columns. No migration is run by the backend automatically.

After applying it, manually verify that an existing profile returns null for the
new fields, then PUT and GET valid fitness values and confirm other fields remain
intact. Automated tests mock the database and do not validate the live schema.
Frontend Profile persistence is still a separate change.

## Food logging API

All food-log endpoints require `Authorization: Bearer <access_token>`
using the token returned by `/api/auth/login`. The existing `requireAuth`
middleware verifies the token through Supabase Auth. Ownership always comes from
`req.user.id`; any `user_id` supplied in a body or query is ignored, including
another user's UUID. These responses use `Cache-Control: no-store`.

### POST /api/food-logs

Send a JSON object containing `food_id`, `grams` and optionally `eaten_at`.
`food_id` must be an existing integer `foods.id` from `GET /api/foods`;
the example ID below is illustrative:

```json
{
  "food_id": 1,
  "grams": 150,
  "eaten_at": "2026-07-01T12:00:00+01:00"
}
```

- `food_id`: positive integer matching an existing food, otherwise 400.
- `grams`: number greater than 0 and at most 5000.
- `eaten_at`: ISO 8601 timestamp with `Z` or a `±HH:MM` offset. It is stored
  as UTC. When omitted, the current server time is used.

The backend supplies the verified Auth UUID as `user_id`. Success is 201 with
the inserted row as a JSON object, including its `user_id`.

### Choosing a day

Both GET routes take one of:

- `from` and `to`: ISO 8601 timestamps with an offset, covering `from`
  (inclusive) to `to` (exclusive), at most 48 hours apart. **Clients should use
  this**, passing the user's local midnight to the next local midnight, so
  entries land on the user's day rather than the UTC day.
- `date=YYYY-MM-DD` (legacy): the UTC day `00:00:00Z` through `23:59:59.999Z`.

When both are given, `from`/`to` wins. A missing range returns 400 with
`{ "error": "date is required" }`; invalid values also return 400.

### GET /api/food-logs

Returns 200 with an array of only the verified user's entries in the range,
including joined `foods` details. An empty day returns `[]`.

### GET /api/food-logs/totals

Returns 200 with `{ "calories": 300, "protein": 30, "carbs": 15, "fat": 7.5 }`
(example values). Only the verified user's entries contribute. Nutrients are
scaled by grams / 100, summed, and rounded to one decimal. An empty day returns
zero for all four totals.

### GET /api/food-logs/streaks?timezone=Europe%2FLondon

Requires a single valid IANA time zone name, such as `Europe/London` or
`UTC`. Missing or invalid values return 400. The response is
`{ "currentStreak": 2, "longestStreak": 5, "loggedToday": false }`.

Each distinct local calendar date with a food log counts as one day. Today is
determined in the requested time zone, and future calendar dates are excluded.
The current streak can end today or yesterday. It becomes zero after a full
calendar day without a log. The longest streak covers all qualifying history,
including the current streak. With no qualifying dates, both counts are zero
and `loggedToday` is false. The endpoint recalculates from the user's stored
logs, so backdated entries and deletions are reflected on the next request.

### DELETE /api/food-logs/:logId

Deletes one of the verified user's entries. `logId` may be a positive integer or
UUID; anything else returns 400. Returns 200 with `{ "id": ... }`, or 404 when
no entry with that ID belongs to the user (another user's entry is never
revealed or deleted).

### Errors

Missing, malformed, invalid or expired credentials return 401 before database
access. Authentication rate limits return 429 and service failures return a
generic 503. Database failures return 500 with a generic JSON `error` message;
database diagnostics are not exposed. Malformed JSON bodies return 400.

### Food catalogue

`GET /api/foods` stays public and lists all foods. `POST /api/foods` now
requires a bearer token and validates its body: `name` (1-200 characters after
trimming) and per-100g `calories` (0-1000), `protein`, `carbs` and `fat`
(each 0-100). Other fields are ignored.

### GET /api/foods/search?q=oats

Searches Open Food Facts by product name. Requires a bearer token. `q` is
lower-cased and reduced to letters, digits, spaces and in-word `-`/`'` (so search
syntax can't be injected), and must then be 2-100 characters, otherwise 400.

Returns 200 with up to 20 products whose nutrition table is complete:

```json
{
  "query": "rolled oats",
  "results": [
    { "barcode": "9310645356686", "name": "Rolled Oats", "brand": "Coles",
      "quantity": "1800 g", "food_id": null }
  ]
}
```

Results are choices only: nothing is saved. `food_id` is set when that barcode
is already in `foods`, so the client can use it directly. Otherwise, fetch and
save the product with `GET /api/foods/barcode/:barcode`.

Open Food Facts asks for low search traffic, so results are cached for 10
minutes per query and the server sends at most 8 searches a minute in total.
Beyond that it returns 429 with `Retry-After`; cached queries still work.
Upstream failures return 502 and timeouts (5 seconds) 504.

### GET /api/foods/barcode/:barcode

Requires a bearer token, because a lookup can add to the shared `foods` table.
`barcode` must be 8, 12, 13 or 14 digits, otherwise 400. A barcode already in
`foods` returns 200 with that row. Otherwise the product is fetched from Open
Food Facts, saved once (the `barcode` column is unique, from
`backend/sql/food-barcode.sql`) and returned with 201. Products without
calories, protein, carbs and fat per 100g are rejected with 502 rather than
saved with guessed values. Unknown products return 404, and an Open Food Facts
timeout (5 seconds) returns 504. Responses use `Cache-Control: no-store`.

### Database compatibility

The database client remains backend-only and uses `SUPABASE_SECRET_KEY`; it is
never signed in as an end user. Because this privileged client bypasses RLS,
the route's verified ownership filter is essential on every read and totals query.

A read-only OpenAPI schema inspection on 2026-11-09 confirmed that the configured
project exposes `food_logs` and describes `user_id` as a string with `uuid`
format, compatible with Supabase Auth UUIDs. This inspection read metadata only;
it did not retrieve food-log records or write data. No schema definitions or
migrations are tracked in this repository. The OpenAPI metadata does not establish
an `auth.users(id)` foreign key, nullability enforcement, RLS policies or grants.
Manually verify those constraints and permissions, and whether any legacy rows
use IDs from a different user system. This change does not migrate or reassign
existing data. Automated tests use only mocked Supabase calls.

## Integration with teammates

- Cian owns registration, available at POST /api/auth/register. Agree on email
  confirmation settings: users must complete any required confirmation before
  password login succeeds. Use Supabase Auth UUIDs as user IDs.
- Akriti can submit email/password to login, retain the returned session securely
  for the target platform, send the access token in the Authorization header,
  and call /me to check identity. Clear the frontend session on successful logout;
  do not log credentials or tokens. Show validation, authentication, rate-limit
  and service-unavailable states separately.
- Token renewal is not included in US2 here. Agree on frontend-owned renewal or
  a later Express refresh endpoint; otherwise users must log in again after the
  access token expires. Merely receiving a refresh token does not auto-refresh it.
- Ryan's food-log endpoints now require the same bearer token and derive all
  ownership from the verified Auth UUID. Clients should omit `user_id` and send
  the Authorization header on creates, daily reads, totals and deletes. Keep the shared
  database client out of sign-in. See Food logging API above.

Each request gets a new authentication client with persistSession,
autoRefreshToken and detectSessionInUrl disabled. Ordinary authentication uses
the publishable key. The privileged database singleton is never signed in;
a separate backend-only secret-key client performs explicit session revocation.

## Verification

From backend:

    npm test

The tests mock both the database module and Supabase SDK, replace credentials
with dummy values, and block external fetch. No real users or database records
are created or changed. Tests cover login, bearer verification, local logout,
provider failures, client configuration, concurrent user isolation, profile
validation and identity isolation, CORS, and the existing food routes. Profile
tests verify API behavior and query arguments, not the live `profiles` schema.

Supabase references:
- https://supabase.com/docs/reference/javascript/auth-signinwithpassword
- https://supabase.com/docs/reference/javascript/auth-getuser
- https://supabase.com/docs/reference/javascript/auth-admin-signout
- https://supabase.com/docs/guides/auth/signout
