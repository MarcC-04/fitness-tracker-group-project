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

## Profile API

### GET /api/profile

Send `Authorization: Bearer <access_token>`. Returns the verified user's
`id`, `email`, `display_name`, `height_cm`, `weight_kg`,
`daily_calorie_goal`, and `weekly_food_budget`. Profile fields are `null` when
the user does not yet have a row. The user ID always comes from the verified
token; query parameters cannot select another user's profile.

### PUT /api/profile

Send the same authorization header and a JSON object containing at least one of:

- `display_name`: non-empty string, at most 50 characters
- `height_cm`: number from 50 through 300
- `weight_kg`: number from 20 through 500
- `daily_calorie_goal`: whole number from 500 through 10000
- `weekly_food_budget`: number from 0 through 100000

Unknown fields are ignored. The user ID is taken from the verified token, not
the request body. Requests without any supported field and invalid field values
return 400. Profile responses use `Cache-Control: no-store`; database errors
return a generic 500.

The configured Supabase project must have a `profiles` table with `id`,
`display_name`, `height_cm`, `weight_kg`, `daily_calorie_goal`,
`weekly_food_budget`, and `updated_at` columns. `id` must match the Supabase Auth
user UUID. This backend integration does not include a database migration, so
add or verify that table in the target project separately.

## Food logging API

All three food-log endpoints require `Authorization: Bearer <access_token>`
using the token returned by `/api/auth/login`. The existing `requireAuth`
middleware verifies the token through Supabase Auth. Ownership always comes from
`req.user.id`; any `user_id` supplied in a body or query is ignored, including
another user's UUID. These responses use `Cache-Control: no-store`.

### POST /api/food-logs

Send a JSON object containing `food_id`, `grams` and `eaten_at`.
`food_id` must be an existing integer `foods.id` from `GET /api/foods`;
the example ID below is illustrative:

```json
{
  "food_id": 1,
  "grams": 150,
  "eaten_at": "2026-01-01T12:00:00Z"
}
```

The backend supplies the verified Auth UUID as `user_id`. Success remains 201
with the inserted row as a JSON object, including its `user_id`.

### GET /api/food-logs?date=YYYY-MM-DD

Returns 200 with an array of only the verified user's entries for that UTC day,
including joined `foods` details. An empty day returns `[]`.

### GET /api/food-logs/totals?date=YYYY-MM-DD

Returns 200 with `{ "calories": 300, "protein": 30, "carbs": 15, "fat": 7.5 }`
(example values). Only the verified user's entries contribute. Nutrients remain
scaled by grams / 100, summed, and rounded to one decimal. An empty day returns
zero for all four totals.

Both GET routes require `date`; missing dates return 400 with
`{ "error": "date is required" }`. The existing inclusive UTC boundaries
`00:00:00Z` through `23:59:59.999Z` are preserved. Missing, malformed, invalid or
expired credentials return 401 before database access. Authentication rate limits
return 429 and service failures return a generic 503. Existing food-log database
errors retain their 500 JSON `error` envelope. The public food catalogue routes
at `/api/foods` are unchanged.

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
  the Authorization header on creates, daily reads and totals. Keep the shared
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
