const { test, assert, fixture, response, deferred, flush, createRouter } = require('./helpers/frontend.cjs');
const uuid = n => '20000000-0000-0000-0000-' + String(n).padStart(12, '0');
const week = '2026-11-16';
const settle = async () => { await flush(); await flush(); };
function workout(n, started = '2026-11-20T10:00:00Z', completed = '2026-11-20T11:00:00Z') {
  return { id: uuid(n), started_at: started, completed_at: completed };
}
function summary(f, budget = 6000, spent = 1234, selected = week) {
  return { week_start: selected, week_end: f.budgetApi.shiftDate(selected, 6), weekly_budget_cents: budget,
    total_spent_cents: spent, remaining_budget_cents: budget === null ? null : budget - spent,
    over_budget: budget === null ? null : spent > budget };
}
function setup(platform = 'web') {
  const f = fixture(platform);
  f.now = Date.parse('2026-11-21T12:00:00Z');
  f.raw = JSON.stringify(f.saved());
  f.profile = { ...f.profile, display_name: 'Alex', goal: 'Build muscle', level: 'Beginner' };
  f.handleWorkoutRequest = async () => response(200, { workouts: [workout(1)] });
  f.handleBudgetRequest = async url => response(200, summary(f, 6000, 1234, new URL(url).searchParams.get('week')));
  return f;
}
function progress(screen) { return screen.nodes().find(n => n.props?.accessibilityRole === 'progressbar').props; }
const tidy = value => JSON.parse(JSON.stringify(value));

test('Dashboard waits for verified auth and loads all four independent read-only sections', async () => {
  const f = setup(), auth = deferred(), profile = deferred(), budget = deferred(), workouts = deferred(), streak = deferred();
  f.handleRequest = () => auth.promise;
  f.handleProfileRequest = () => profile.promise;
  f.handleBudgetRequest = () => budget.promise;
  f.handleWorkoutRequest = () => workouts.promise;
  f.handleStreakRequest = () => streak.promise;
  const screen = await f.restore('dashboard');
  assert.match(screen.text(), /Checking your session/);
  assert.equal(f.profileRequests.length + f.budgetRequests.length + f.workoutRequests.length + f.streakRequests.length, 0);
  auth.resolve(response(200, { user: f.user })); await settle();
  assert.match(screen.text(), /Loading your profile/);
  assert.match(screen.text(), /Loading your weekly budget/);
  assert.match(screen.text(), /Loading your workouts/);
  assert.match(screen.text(), /Loading your food logging streak/);
  profile.resolve(response(200, { profile: { id: f.user.id, ...f.profile } })); await settle();
  assert.match(screen.text(), /Welcome back, Alex/);
  assert.match(screen.text(), /Build muscle/); assert.match(screen.text(), /Beginner fitness level/);
  budget.resolve(response(200, summary(f))); await settle();
  assert.match(screen.text(), /47\.66/); assert.match(screen.text(), /Loading your workouts/);
  workouts.resolve(response(200, { workouts: [workout(1)] })); await settle();
  assert.match(screen.text(), /Latest completion/);
  assert.match(screen.text(), /Loading your food logging streak/);
  streak.resolve(response(200, { currentStreak: 2, longestStreak: 5, loggedToday: true })); await settle();
  assert.match(screen.text(), /Current streak 2 days.*Personal best 5 days/);
  const reads = [...f.profileRequests, ...f.budgetRequests, ...f.workoutRequests, ...f.streakRequests];
  assert.equal(reads.length, 4);
  assert.ok(reads.every(call => call.method === 'GET' && call.headers.Authorization === 'Bearer synthetic-token'));
  assert.equal(new URL(f.budgetRequests[0].url).pathname, '/api/food-purchases/weekly');
  assert.equal(new URL(f.budgetRequests[0].url).searchParams.get('week'), week);
  screen.blur(); assert.equal(f.timers.size, 0);
});

test('Food streak card follows the welcome banner and reloads on return from Food Log', async () => {
  const previousTZ = process.env.TZ;
  process.env.TZ = 'America/New_York';
  try {
    const f = setup();
    const router = createRouter(['/dashboard']);
    const screen = await f.restore('dashboard', router);
    const sections = screen.nodes().map(n => n.props?.testID);
    assert.deepEqual(Array.from(screen.nodes().find(node => node.type === 'scroll').props.children.slice(0, 2), node => node.props.testID),
      ['dashboard-welcome', 'dashboard-food-streak']);
    assert.ok(sections.indexOf('dashboard-food-streak') < sections.indexOf('dashboard-profile'));
    assert.ok(screen.nodes().some(n => n.type === 'icon' && n.props.name === 'flame' && n.props.color === '#EA580C'));
    assert.match(screen.text(), /Current streak 0 days.*Personal best 0 days/);
    assert.match(screen.text(), /Log food today to start a streak/);
    assert.match(f.streakRequests[0].url, /\/api\/food-logs\/streaks\?timezone=America%2FNew_York$/);
    screen.button('Log food').onPress();
    assert.equal(router.stack.at(-1), '/food-log');
    screen.blur();
    f.handleStreakRequest = async () => response(200, { currentStreak: 1, longestStreak: 4, loggedToday: true });
    router.back();
    screen.focus(); await settle();
    assert.equal(f.streakRequests.length, 2);
    assert.match(screen.text(), /Current streak 1 day .*Personal best 4 days/);
    assert.match(screen.text(), /You logged food today/);
    const textColor = text => [screen.nodes().find(n => n.type === 'text' && n.props.children === text).props.style]
      .flat().filter(Boolean).at(-1).color;
    assert.equal(textColor('1 day'), '#EA580C');
    assert.equal(textColor('Current streak'), '#152338');
    assert.equal(textColor('4 days'), '#18395c');
    screen.blur();
  } finally { if (previousTZ === undefined) delete process.env.TZ; else process.env.TZ = previousTZ; }
});

test('Food streak errors leave the dashboard usable and support retry', async () => {
  const f = setup();
  f.handleStreakRequest = async () => response(503);
  const screen = await f.restore('dashboard');
  assert.match(screen.text(), /Unable to load your food logging streak/);
  assert.match(screen.text(), /Welcome back, Alex.*Latest completion/);
  screen.button('Log food');
  f.handleStreakRequest = async () => response(200, { currentStreak: 3, longestStreak: 2, loggedToday: false });
  screen.button('Retry loading streak').onPress(); await settle();
  assert.match(screen.text(), /Unable to load your food logging streak/);
  assert.doesNotMatch(screen.text(), /Current streak/);
  f.handleStreakRequest = async () => response(200, { currentStreak: 3, longestStreak: 4, loggedToday: false });
  screen.button('Retry loading streak').onPress(); await settle();
  assert.match(screen.text(), /Current streak 3 days.*Personal best 4 days/);
  assert.match(screen.text(), /Log food today to keep your streak going/);
  assert.equal(f.streakRequests.length, 3);
  screen.blur();
});

for (const [name, budget, spent, expected, percent] of [
  ['within budget', 6000, 1234, /Within budget/, 21],
  ['over budget', 6000, 7345, /Over budget by/, 100],
  ['exactly spent', 6000, 6000, /0\.00/, 100],
  ['unset target with spending', null, 1234, /Budget not set/, undefined],
  ['zero target without spending', 0, 0, /Zero weekly budget/, 0],
  ['zero target with spending', 0, 1234, /Over budget/, 100],
]) test(`Dashboard budget: ${name}`, async () => {
  const f = setup(); f.handleBudgetRequest = async () => response(200, summary(f, budget, spent));
  const screen = await f.restore('dashboard');
  assert.match(screen.text(), expected);
  assert.ok(screen.text().includes(f.budgetApi.euros(spent)));
  assert.equal(progress(screen).accessibilityValue.now, percent);
  if (budget === null) assert.match(progress(screen).accessibilityValue.text, /not set/);
  else assert.ok(progress(screen).accessibilityValue.text.includes(f.budgetApi.euros(budget)));
  if (budget !== null && spent > budget) assert.ok(screen.text().includes(f.budgetApi.euros(spent - budget)));
  screen.button('Food Budget'); screen.blur();
});

for (const fields of [
  { display_name: null, goal: null, level: null },
  { display_name: '   ', goal: null, level: 'Intermediate' },
  { display_name: '  Jamie  ', goal: 'Get fitter', level: null },
]) test(`Incomplete profile renders useful fallbacks: ${JSON.stringify(fields)}`, async () => {
  const f = setup(); f.profile = { ...f.profile, ...fields };
  f.handleWorkoutRequest = async () => response(200, { workouts: [] });
  const screen = await f.restore('dashboard');
  assert.match(screen.text(), fields.display_name?.trim() ? /Welcome back, Jamie/ : /Welcome back\./);
  assert.match(screen.text(), fields.goal ? /Get fitter/ : /Choose your fitness goal/);
  assert.doesNotMatch(screen.text(), /undefined|null|NaN/);
  assert.match(screen.text(), /Your first workout is waiting/);
  assert.match(screen.text(), /No completed workouts/);
  assert.equal(screen.nodes().filter(n => n.props?.accessibilityLabel === 'View latest completed workout').length, 0);
  screen.button('Open workouts'); screen.button('Profile'); screen.blur();
});

test('Workout summary uses completion dates, latest completion, newest ongoing and recent starts', async () => {
  const f = setup();
  const rows = [
    workout(1, '2026-11-21T08:00:00Z', null),
    workout(2, '2026-11-20T08:00:00Z', '2026-11-20T09:00:00Z'),
    workout(3, '2026-11-19T08:00:00Z', null),
    workout(4, '2026-11-10T08:00:00Z', '2026-11-21T09:00:00Z'),
    workout(5, '2026-11-09T08:00:00Z', '2026-11-10T09:00:00Z'),
  ];
  f.handleWorkoutRequest = async () => response(200, { workouts: rows });
  const screen = await f.restore('dashboard');
  const data = f.dashboardApi.workoutOverview(rows, week, f.now);
  assert.equal(data.completedThisWeek, 2); assert.equal(data.latestCompleted.id, uuid(4));
  assert.equal(data.ongoing.id, uuid(1)); assert.deepEqual(tidy(data.recent.map(w => w.id)), [uuid(1), uuid(2), uuid(3)]);
  screen.button('Resume workout').onPress();
  assert.deepEqual(tidy(screen.routes.at(-1)), { pathname: '/workouts', params: { workoutId: uuid(1) } });
  screen.button('View latest completed workout').onPress();
  assert.deepEqual(tidy(screen.routes.at(-1)), { pathname: '/workouts', params: { workoutId: uuid(4) } });
  assert.equal(f.workoutRequests.filter(r => r.method !== 'GET').length, 0);
  screen.blur();
});

test('Capped history qualifies weekly count and latest completion instead of inventing lifetime statistics', async () => {
  const f = setup(); const rows = Array.from({ length: 50 }, (_, i) => workout(i + 1));
  f.handleWorkoutRequest = async () => response(200, { workouts: rows });
  const screen = await f.restore('dashboard');
  assert.match(screen.text(), /50\+/); assert.match(screen.text(), /At least this many/);
  assert.match(screen.text(), /Older completions and ongoing workouts/);
  assert.doesNotMatch(screen.text(), /lifetime|total workouts/i);
  assert.equal(f.dashboardApi.workoutOverview(rows, week, f.now).limited, true);
  screen.blur();
});

for (const section of ['profile', 'budget', 'workouts']) {
  for (const failure of ['network', 500, 429, 'malformed']) test(`${section} ${failure} stays isolated and can be retried`, async () => {
    const f = setup();
    const key = { profile: 'handleProfileRequest', budget: 'handleBudgetRequest', workouts: 'handleWorkoutRequest' }[section];
    const original = f[key];
    f[key] = async () => {
      if (failure === 'network') throw new Error('Offline');
      return failure === 'malformed' ? response(200, {}) : response(failure);
    };
    const screen = await f.restore('dashboard');
    assert.match(screen.text(), failure === 429 ? /Too many requests/ : /Unable|unavailable|Invalid/);
    assert.ok(f.raw); assert.equal(f.removed, 0); assert.deepEqual(screen.routes, []);
    if (section !== 'profile') assert.match(screen.text(), /Welcome back, Alex/);
    if (section !== 'budget') assert.match(screen.text(), /47\.66/);
    if (section !== 'workouts') assert.match(screen.text(), /Latest completion/);
    const before = [f.profileRequests.length, f.budgetRequests.length, f.workoutRequests.length];
    f[key] = original;
    screen.button(`Retry loading ${section}`).onPress(); await settle();
    const after = [f.profileRequests.length, f.budgetRequests.length, f.workoutRequests.length];
    assert.deepEqual(after.map((n, i) => n - before[i]), ['profile', 'budget', 'workouts'].map(s => s === section ? 1 : 0));
    assert.match(screen.text(), /Welcome back, Alex/); assert.match(screen.text(), /47\.66/); assert.match(screen.text(), /Latest completion/);
    screen.blur();
  });
}

test('Foreign profile and inconsistent weekly data are rejected without hiding workout activity', async () => {
  const f = setup();
  f.handleProfileRequest = async () => response(200, { profile: { ...f.profile, id: 'other-user', display_name: 'Private name' } });
  f.handleBudgetRequest = async () => response(200, { ...summary(f), remaining_budget_cents: 999999 });
  const screen = await f.restore('dashboard');
  assert.doesNotMatch(screen.text(), /Private name|999999/);
  screen.button('Retry loading profile'); screen.button('Retry loading budget');
  assert.match(screen.text(), /Latest completion/); screen.blur();
});

for (const section of ['profile', 'budget', 'workouts', 'streak']) test(`${section} 401 delegates to shared auth, stops retrying and permits manual recovery`, async () => {
  const f = setup();
  const key = { profile: 'handleProfileRequest', budget: 'handleBudgetRequest', workouts: 'handleWorkoutRequest', streak: 'handleStreakRequest' }[section];
  const original = f[key]; f[key] = async () => response(401);
  const screen = await f.restore('dashboard'); await settle();
  assert.equal(f.requests.length, 2); assert.ok(f.raw); assert.deepEqual(screen.routes, []);
  await settle(); assert.equal(f.requests.length, 2);
  f[key] = original; screen.button(`Retry loading ${section}`).onPress(); await settle();
  assert.match(screen.text(), /Welcome back, Alex/); assert.match(screen.text(), /47\.66/); assert.match(screen.text(), /Latest completion/);
  screen.blur();
});

for (const platform of ['web', 'ios']) test(`${platform}: replacement account immediately hides old data and rejects late old responses`, async () => {
  const f = setup(platform); const screen = await f.restore('dashboard');
  assert.match(screen.text(), /Welcome back, Alex/);
  screen.blur();
  const pending = deferred();
  f.handleProfileRequest = f.handleBudgetRequest = f.handleWorkoutRequest = () => pending.promise;
  screen.focus(); await settle();
  const obsolete = [f.profileRequests.at(-1), f.budgetRequests.at(-1), f.workoutRequests.at(-1)];
  assert.equal(obsolete.length, 3);
  f.user = { id: 'second-user', email: 'second@example.com' };
  await f.api.saveSession({ ...f.saved(), access_token: 'replacement-token', user: f.user });
  screen.render();
  assert.doesNotMatch(screen.text(), /Alex|47\.66|Latest completion/);
  f.handleProfileRequest = async () => response(200, { profile: { ...f.profile, id: f.user.id, display_name: 'Taylor' } });
  f.handleBudgetRequest = async () => response(200, summary(f, 10000, 1000));
  f.handleWorkoutRequest = async () => response(200, { workouts: [] });
  screen.appState('active'); await settle();
  assert.match(screen.text(), /Taylor/); assert.match(screen.text(), /90\.00/);
  assert.ok(obsolete.every(r => r.signal.aborted));
  pending.resolve(response(200, { profile: { ...f.profile, id: 'verified-id', display_name: 'Alex' }, ...summary(f), workouts: [workout(99)] }));
  await settle();
  assert.doesNotMatch(screen.text(), /Alex|47\.66|Latest completion/);
  assert.match(screen.text(), /Taylor/); screen.blur(); assert.equal(f.timers.size, 0);
});

for (const platform of ['web', 'ios']) test(`${platform}: logout cancels pending reads and late results cannot reveal private data`, async () => {
  const f = setup(platform), pending = deferred();
  f.handleProfileRequest = f.handleBudgetRequest = f.handleWorkoutRequest = () => pending.promise;
  const screen = await f.restore('dashboard');
  f.handleRequest = async () => response(204);
  await screen.button('Log out').onPress(); await settle();
  assert.equal(f.raw, null); assert.deepEqual(screen.routes, ['/']);
  assert.ok([...f.profileRequests, ...f.budgetRequests, ...f.workoutRequests].every(r => r.signal.aborted));
  pending.resolve(response(200, { profile: { id: f.user.id, ...f.profile }, ...summary(f), workouts: [workout(1)] })); await settle();
  assert.doesNotMatch(screen.text(), /Alex|47\.66|Workout activity/);
  screen.blur(); screen.focus(); await settle();
  assert.equal(screen.routes.at(-1), '/login'); screen.blur(); assert.equal(f.timers.size, 0);
});

test('A failed logout preserves the overview and disables all actions while pending', async () => {
  const f = setup(); const screen = await f.restore('dashboard'); const pending = deferred();
  f.handleRequest = () => pending.promise;
  const result = screen.button('Log out').onPress(); await settle();
  for (const title of ['Profile', 'Food Budget', 'Spin Your Savings', 'Log food', 'Open workouts', 'View latest completed workout']) {
    assert.equal(screen.button(title).disabled, true);
  }
  pending.resolve(response(503)); await result; await settle();
  assert.ok(f.raw); assert.match(screen.text(), /Log out is unavailable/); assert.match(screen.text(), /Alex/);
  screen.blur();
});

test('A timed-out section offers retry while other summaries remain available', async () => {
  const f = setup(); const original = f.handleBudgetRequest;
  f.handleBudgetRequest = (url, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('Timeout')));
  });
  const screen = await f.restore('dashboard'); await f.advance(10000);
  screen.button('Retry loading budget'); assert.match(screen.text(), /Latest completion/);
  f.handleBudgetRequest = original; screen.button('Retry loading budget').onPress(); await settle();
  assert.match(screen.text(), /47\.66/); assert.ok(f.raw); screen.blur();
});

test('Quick navigation and recent sessions use Expo Router paths without performing writes', async () => {
  const f = setup(); const router = createRouter(['/dashboard']); const screen = await f.restore('dashboard', router);
  for (const [title, path] of [['Profile', '/profile'], ['Workout Progress', '/workout-progress'], ['Food Budget', '/budget'], ['Spin Your Savings', '/treat-roulette'], ['Open workouts', '/workouts']]) {
    screen.button(title).onPress(); assert.equal(screen.routes.at(-1), path);
  }
  const item = screen.nodes().find(n => n.type === 'press' && n.props?.accessibilityLabel?.startsWith('View completed workout started'));
  assert.ok(item); item.props.onPress();
  assert.deepEqual(tidy(screen.routes.at(-1)), { pathname: '/workouts', params: { workoutId: uuid(1) } });
  assert.ok([...f.profileRequests, ...f.workoutRequests, ...f.budgetRequests].every(r => r.method === 'GET'));
  screen.blur();
});

for (const [width, fontScale, layout] of [[1440, 1, 'wide'], [390, 1, 'stacked'], [320, 1, 'stacked'], [1100, 1.8, 'stacked']]) {
  test(`Layout adapts at ${width}px and font scale ${fontScale}`, async () => {
    const f = setup(); f.viewport = { width, height: 800, fontScale };
    const screen = await f.restore('dashboard');
    assert.ok(screen.nodes().some(n => n.props?.testID === `dashboard-${layout}`));
    screen.button('Profile'); screen.button('Food Budget'); screen.button('Open workouts'); screen.blur();
  });
}

test('Date calculations use local Monday-Sunday boundaries and completion times across DST and year changes', () => {
  const f = setup(); const screen = f.screen('dashboard'); const { workoutOverview } = f.dashboardApi;
  const previousTZ = process.env.TZ;
  try {
    process.env.TZ = 'Europe/Dublin';
    const rows = [
      workout(1, '2026-10-01T00:00:00Z', '2026-10-18T22:59:59Z'), // Sunday local
      workout(2, '2026-10-01T00:00:00Z', '2026-10-18T23:00:00Z'), // Monday local (UTC+1)
      workout(3, '2026-10-01T00:00:00Z', '2026-10-25T23:59:59Z'), // Sunday local (UTC+0)
      workout(4, '2026-10-01T00:00:00Z', '2026-10-26T00:00:00Z'), // next Monday
    ];
    assert.equal(workoutOverview(rows, '2026-10-19', Date.parse('2026-10-26T12:00:00Z')).completedThisWeek, 2);
    assert.equal(workoutOverview([workout(5, '2026-12-01T00:00:00Z', '2027-01-01T12:00:00Z')], '2026-12-28', Date.parse('2027-01-02')).completedThisWeek, 1);
    assert.equal(workoutOverview([workout(6, '2024-02-01T00:00:00Z', '2024-02-29T12:00:00Z')], '2024-02-26', Date.parse('2024-03-01')).completedThisWeek, 1);
    assert.equal(workoutOverview([workout(7)], week, Date.parse('2026-11-19')).completedThisWeek, 0);
    assert.equal(workoutOverview([], week).latestCompleted, null);
    process.env.TZ = 'America/Los_Angeles';
    assert.equal(workoutOverview([workout(8, '2026-11-01T00:00:00Z', '2026-11-16T07:59:59Z')], week, Date.parse('2026-11-21')).completedThisWeek, 0);
    assert.equal(workoutOverview([workout(8, '2026-11-01T00:00:00Z', '2026-11-16T08:00:00Z')], week, Date.parse('2026-11-21')).completedThisWeek, 1);
  } finally { if (previousTZ === undefined) delete process.env.TZ; else process.env.TZ = previousTZ; }
  screen.blur();
});

test('An open Dashboard advances the week at local midnight and reloads budget and streak', async () => {
  const f = setup(); f.now = new Date(2026, 10, 22, 23, 59, 59).getTime();
  f.raw = JSON.stringify({ ...f.saved(), expires_at: f.now / 1000 + 86400 });
  const screen = await f.restore('dashboard'); const before = [f.profileRequests.length, f.workoutRequests.length];
  assert.equal(new URL(f.budgetRequests.at(-1).url).searchParams.get('week'), week);
  await f.advance(1100); await settle();
  assert.equal(new URL(f.budgetRequests.at(-1).url).searchParams.get('week'), '2026-11-23');
  assert.equal(f.streakRequests.length, 2);
  assert.deepEqual([f.profileRequests.length, f.workoutRequests.length], before);
  assert.match(screen.text(), /23 Nov 2026/); screen.blur(); assert.equal(f.timers.size, 0);
});

test('A local midnight within the same week refreshes just the streak and clears the logged-today message', async () => {
  const f = setup(); f.now = new Date(2026, 10, 20, 23, 59, 59).getTime();
  f.raw = JSON.stringify(f.saved());
  f.handleStreakRequest = async () => response(200, { currentStreak: 2, longestStreak: 2, loggedToday: true });
  const screen = await f.restore('dashboard');
  assert.match(screen.text(), /You logged food today/);
  f.handleStreakRequest = async () => response(200, { currentStreak: 2, longestStreak: 2, loggedToday: false });
  const before = [f.profileRequests.length, f.budgetRequests.length, f.workoutRequests.length];
  await f.advance(1100); await settle();
  assert.deepEqual([f.profileRequests.length, f.budgetRequests.length, f.workoutRequests.length], before);
  assert.equal(f.streakRequests.length, 2);
  assert.match(screen.text(), /Log food today to keep your streak going/);
  screen.blur();
});

for (const offset of ['2026-11-15T23:30:00-08:00', '2026-11-16T00:30:00+13:00']) {
  test(`Budget week is based on local calendar rather than UTC: ${offset}`, async () => {
    const previousTZ = process.env.TZ;
    process.env.TZ = offset.endsWith('-08:00') ? 'America/Los_Angeles' : 'Pacific/Auckland';
    try {
      const f = setup(); f.now = Date.parse(offset); f.raw = JSON.stringify(f.saved());
      const screen = await f.restore('dashboard');
      assert.equal(new URL(f.budgetRequests[0].url).searchParams.get('week'), offset.endsWith('-08:00') ? '2026-11-09' : '2026-11-16');
      screen.blur();
    } finally { if (previousTZ === undefined) delete process.env.TZ; else process.env.TZ = previousTZ; }
  });
}

for (const complete of [true, false]) {
  test(`Profile ${complete ? 'details follow' : 'setup precedes'} the weekly summaries`, async () => {
    const f = setup(); if (!complete) f.profile.goal = null;
    const screen = await f.restore('dashboard');
    const summaries = screen.nodes().map(n => n.props?.testID).filter(id => id === 'dashboard-wide' || id === 'dashboard-profile');
    assert.deepEqual(summaries, complete ? ['dashboard-wide', 'dashboard-profile'] : ['dashboard-profile', 'dashboard-wide']);
    screen.button('Profile'); screen.button('Log food'); screen.button('Workout Progress');
    screen.button('Open workouts').onPress(); assert.equal(screen.routes.at(-1), '/workouts');
    assert.equal(f.workoutRequests.filter(call => call.method !== 'GET').length, 0);
    screen.blur();
  });
}
