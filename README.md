# CS353 - GetFitGetRich

React Native + Expo frontend and Node.js + Express backend.

## Requirements

Use Node.js 24 LTS (tested with 24.15.0) and npm on Windows or macOS.
Run commands from the project root unless a step says otherwise.

## Install dependencies

```sh
cd backend
npm ci
cd ../frontend
npm ci
cd ..
```

Use `npm ci` after pulling dependency changes to install the versions in the lockfiles.

## Configure Supabase for the backend

Use backend/.env.example as a guide for backend/.env. Set SUPABASE_URL,
SUPABASE_PUBLISHABLE_KEY and SUPABASE_SECRET_KEY from the same Supabase project.
If .env already exists, preserve its values and add only missing settings.
Keep the secret key exclusively on the backend. Automated tests need no real keys.

See [backend authentication](backend/AUTH.md) for login/logout endpoints, response
formats, session behaviour and frontend/registration integration.

## Configure Gemini for the backend 

Install the Google Gemini SDK from the backend directory:

```sh****
cd backend
npm install @google/genai
```

Obtain an API key from Google AI Studio.

Add the following setting to backend/.env:

GEMINI_API_KEY=your_gemini_api_key


## Configure the frontend API URL

Create `frontend/.env.local` using `frontend/.env.example` as a guide:

```dotenv
EXPO_PUBLIC_API_URL=http://localhost:3000
```

Use the base URL without `/api/health` or a trailing slash; the frontend adds the endpoint.
If `.env.local` already exists, update only this setting and preserve other values.
`EXPO_PUBLIC_` values are included in the browser bundle: never put secrets here.
Restart Expo and reload the page after changing this setting.

## Start the backend (terminal 1)

```sh
cd backend
npm run dev
```

The backend listens on `http://localhost:3000`. Keep this terminal running.
Node's built-in watch mode restarts it after backend code changes.
For a server without automatic restarts, use `npm start` instead.
Run only one of these commands at a time. Stop it with Ctrl+C.

If port 3000 is occupied, startup now reports the error instead of claiming success.
Stop the previous backend in its terminal before starting another one.
To identify a listener, use PowerShell `Get-NetTCPConnection -LocalPort 3000 -State Listen`
on Windows, or `lsof -nP -iTCP:3000 -sTCP:LISTEN` on macOS.
Do not terminate an unfamiliar process without checking what it is.

If you need a different backend port, set `PORT` before starting:
PowerShell: `$env:PORT = '3001'`; macOS: `PORT=3001 npm run dev`.
Update `EXPO_PUBLIC_API_URL` to match. For the usual setup, leave `PORT` unset.
In PowerShell, `Remove-Item Env:PORT -ErrorAction SilentlyContinue` clears an override.

## Start Expo Web (terminal 2)

```sh
cd frontend
npm run web -- --port 8081
```

Open `http://localhost:8081`. Keep this terminal running too.
If Expo offers a different port, stop the existing Expo instance and retry on 8081.
By default, the backend permits browser requests from `http://localhost:8081`.
For browser access over your local network, optionally set `CORS_ALLOWED_ORIGINS`
in `backend/.env` to a comma-separated list of allowed frontend origins; see
[backend/.env.example](backend/.env.example) for a placeholder LAN example.
A configured list replaces the default, so include localhost if you still use it.
Origins include the scheme, host and port, without a path or trailing slash.
`127.0.0.1`, another port, or another website is a different origin.
Restart the backend after changing the list. A physical phone also needs a
reachable frontend/backend address and matching frontend API URL.

## Verify the connection

1. Open `http://localhost:3000/api/health`: expect `{"status":"ok"}`.
2. Open or reload `http://localhost:8081`: expect `Backend connected: {"status":"ok"}`.
3. In browser DevTools > Network, inspect `/api/health`: expect HTTP 200 and
   `Access-Control-Allow-Origin: http://localhost:8081` in the response headers.

Opening the backend URL directly checks availability, but does not check browser CORS.
If the frontend says the backend is unreachable, check both terminals, the API URL,
and the browser console/network errors. Do not use `mode: "no-cors"` as a workaround.

## Automated tests and checks

```sh
cd backend
npm test
```

Vitest/Supertest tests the Express app directly; no separately running backend is needed.
Tests cover mocked authentication and profile routes, food tracking, the health
response and Expo Web CORS.
They use dummy credentials, mock Supabase and block external fetch; no live database is changed.

Frontend TypeScript check (from `frontend`):

```sh
npx tsc --noEmit
```

The frontend currently has no automated test script. Its `npm run lint` invokes Expo lint;
if ESLint is not installed/configured, Expo may offer to install it. That setup is separate work.

## Dependency security review

Run `npm audit` separately in `backend` and `frontend`.
The backend lockfile updates the transitive `body-parser` dependency from 2.3.0 to 2.4.0
within Express's existing compatible range, addressing GHSA-27r3-jxmh-p828.
The backend audit then reported zero vulnerabilities.

The frontend audit reported 11 affected packages (3 high, 3 moderate, 5 low),
including dependency chains involving Zod, deepmerge, and decode-uri-component.
Some proposed fixes switch Expo/Expo Router major versions, so frontend dependency
remediation needs a separate SDK compatibility review. Do not run `npm audit fix --force`.
Audit results can change as new advisories are published.
