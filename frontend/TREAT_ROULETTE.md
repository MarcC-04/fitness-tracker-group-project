# Spin Your Savings (Treat Roulette)

An optional protected reward screen at `/treat-roulette`, reached from Food Budget's
**Spin Your Savings** button. It always uses the current local Monday-Sunday week,
even if Food Budget was displaying an older week.

## Behaviour

- Reads the existing authenticated `GET /api/food-purchases/weekly?week=YYYY-MM-DD`.
  Uses the existing session lifecycle, request transport and response validation.
  Balances and estimated prices use integer cents. Every spin refreshes the balance.
- Randomly selects uniformly among the displayed eligible options, including
  **Save your money**. The wheel's fixed pointer lands on the selected segment. Short segment names
  stay upright; full names and estimates remain in the compact options list.
- Five editable local example treats; prices and calories are explicitly estimates.
  Food estimates must be positive. Settings stay in memory for this screen/login;
  they are not persisted. Defaults live in `src/lib/treatRoulette.ts`.
- Optional manual remaining-calorie allowance: blank means no calorie filter;
  zero excludes all foods. An entered allowance excludes higher-calorie estimates.
  It is user-provided, not an assertion that a portion fits the user's daily target.
- Unset budgets, zero/exhausted balances, no eligible foods, service errors, retries,
  session expiry, logout, account replacement and local midnight are handled.
- Reduced motion follows the system/browser preference. An explicit instant-results
  link also skips both the spin and brief result/highlight reveal. Results and option names are readable without the
  decorative wheel. Uses React Native Animated, with no new dependencies.
- Spinning, editing estimates and choosing to save make no spending/profile/food-log
  writes. The result links to Food Budget; the user must deliberately enter and save
  an actual purchase there. Nutrition logging remains separate.

## Why manual calories

Profile supports `daily_calorie_goal`, and `/api/food-logs/totals?date=` exists.
The latter aggregates a UTC day without pagination/completeness metadata or
validation of all portions/nutrition joins. It cannot reliably establish today's
local consumed-calorie total. This feature therefore asks for an optional manual
allowance instead of treating incomplete/absent logs as zero consumption.
A future automatic integration needs a validated complete local-day total plus an
explicit calorie goal. This MVP needs no new API, migration or database table.

## Launch with the existing Supabase test account

Preserve the existing environment files and test credentials. See `../README.md`
for dependency installation and API configuration. From two terminals:

```sh
# Terminal 1, repository root
cd backend
npm run dev
```

```sh
# Terminal 2, repository root
cd frontend
npm run web -- --port 8081
```

Open http://localhost:8081 and log in with the existing Supabase test account.
The backend needs its usual Supabase configuration and the already existing
Food Budget setup documented in `../backend/FOOD_PURCHASES.md`; this feature adds
no SQL. Do not put backend secrets in the frontend environment.

1. Go to Dashboard > Food budget. Configure a weekly budget if it is unset, and
   review the current week's actual purchases. These deliberate actions change
   the test account's data, as Food Budget normally does.
2. Open **Spin Your Savings**. Compare budget/spent/balance against Food Budget.
3. Spin and spin again. Verify the pointer, named result, estimated price and kcal.
   Check Network: roulette requests only the auth and weekly-summary reads.
   A result must not create a purchase or food log or change the balance.
4. Choose to save. Verify the unchanged balance and explanation that money has
   not been transferred or permanently saved.
5. Enter 120 kcal, then 0, then clear it. Check the options. Change prices/calories
   under **Customise your wheel**, including a decimal comma and invalid values.
6. With a zero/exhausted budget or no budget, check the explanation and savings
   alternative. Restore the account's intended budget when finished.
7. Test 320px, 390px and desktop widths, keyboard navigation, browser reduced
   motion, instant results, and a screen reader. Option names and results remain
   readable without the wheel. On a device use the existing Expo setup and a
   reachable `EXPO_PUBLIC_API_URL` as explained in the main README.
8. Simulate offline/API errors and retry. Log out during a pending read/animation;
   navigate back and sign into another test account. Previous private values and
   results must remain hidden. Returning to the screen re-verifies the session.

The budget can change after its latest server check. Prices and portions are
examples, so verify actual values before buying. Tokens use the app's existing
expiry/re-login behaviour; this feature does not add token refresh.

## Automated checks

```sh
cd frontend
npm test
npx tsc --noEmit
# Start Expo once after adding the route to regenerate ignored route types.
cd ../backend
npm test -- --maxWorkers=1
```

`tests/treat-roulette.test.cjs` runs the real TS/TSX through the existing in-memory
runtime adapters, including web/iOS/Android branches. It covers cents arithmetic,
price/calorie eligibility, deterministic random inputs and wheel alignment,
loading/failures/retries/timeouts, no write requests, auth/account isolation,
responsive geometry and reduced motion. These adapters do not replace testing
on physical iOS/Android devices or with a real screen reader.

The repository has no ESLint config. Changed-file checks can use the installed
`eslint-config-expo/flat` via ESLint's Node API (`overrideConfigFile: true`,
`overrideConfig: [...require('eslint-config-expo/flat'), { files: ['tests/**/*.cjs'],
languageOptions: { globals: { __dirname: 'readonly' } } }]`), without generating
project configuration or installing dependencies. This is the configuration used
for this feature's lint validation.

## Verified results

- Frontend: 505/505 tests, including 36 Treat Roulette tests.
- Backend: 487/487 tests using `npm test -- --maxWorkers=1`. The default parallel
  run hit a Windows worker-process crash; the single-worker run completed cleanly.
- TypeScript: `tsc --noEmit` passed after Expo regenerated the route types.
- All nine changed TypeScript/TSX/test files passed changed-file Expo flat-config
  lint with zero errors and zero warnings. No lint config or dependency was added.
- Headless Chrome with synthetic intercepted API responses: actual React render
  at 320px, 390px and 1100px without horizontal overflow; smooth animation landed
  on the selected segment; edited prices and manual calorie filtering changed the
  eligible list; reduced motion and choosing to save worked. No API writes or
  browser runtime errors/warnings occurred. No live Supabase data was touched.
- Browser screenshots are local ignored artifacts in `.expo/treat-roulette-checks/`.
  Physical-device and real screen-reader smoke checks remain manual.

## Interface polish

The wheel grows to 420px on desktop and keeps short labels upright while spinning.
The Spin action is the primary control; saving and instant results use quiet,
keyboard-accessible actions. A subtle winning-sector tint and a 280ms fade/slide
reveal use the existing Animated API. Both animations are skipped for reduced
motion and instant results, and cancelled when the session or settings change.
The result and compact calorie settings sit beside the wheel on desktop and stack
below it on mobile. **Customise your wheel** starts collapsed, announces expanded
state, and retains the same five editable example treats. The budget reader,
financial/calorie rules, session lifecycle and no-write guarantee are unchanged.

Polish validation: all 505 frontend tests, TypeScript, and the four changed code/test
files' lint checks passed with zero warnings. Headless Chrome verified 1440px,
1100px, 900px, 390px and 320px layouts, upright labels, the winning tint and reveal,
expanded-state accessibility, estimate editing and calorie filters. Reduced motion
skipped both animations. No write requests or browser runtime warnings occurred.
Polish screenshots are in the ignored `.expo/treat-roulette-polish/` directory.
