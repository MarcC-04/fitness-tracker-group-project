const { test, assert, fixture, response, deferred, flush, createRouter } = require('./helpers/frontend.cjs');
const uuid = n => '30000000-0000-0000-0000-' + String(n).padStart(12, '0');
const tidy = value => JSON.parse(JSON.stringify(value));
const settle = async () => { await flush(); await flush(); };
function data() {
  const completed_workouts = [16, 20, 23].map((day, i) => ({
    id: uuid(i + 1), completed_at: '2026-11-' + day + 'T12:00:00Z',
  }));
  const point = (i, max_weight) => ({ workout_id: completed_workouts[i].id, completed_at: completed_workouts[i].completed_at, max_weight });
  return { completed_workouts, exercises: [
    { name: 'BENCHPRESS', points: [point(2, 45.5), point(0, 40), point(1, 42.5)] },
    { name: 'PUSHUP', points: [point(0, 0), point(2, 0)] }, { name: 'SQUAT', points: [] },
  ] };
}
function setup() {
  const f = fixture(); f.now = Date.parse('2026-11-25T12:00:00Z');
  f.raw = JSON.stringify(f.saved()); f.handleProgressRequest = async () => response(200, data()); return f;
}
function calculator() { const f = fixture(); f.screen('workout-progress'); return f.progressApi; }
function withZone(zone, run) {
  const original = process.env.TZ; process.env.TZ = zone;
  try { run(); } finally { if (original === undefined) delete process.env.TZ; else process.env.TZ = original; }
}
test('Weekly activity zero-fills eight calendar weeks and counts completions instead of starts', () => {
  withZone('Europe/Dublin', () => {
    const weeks = calculator().activityWeeks([
      { started_at: '2026-09-01T12:00:00Z', completed_at: '2026-11-23T00:00:00Z' },
      { completed_at: '2026-11-22T23:59:59Z' }, { completed_at: '2026-11-23T01:00:00Z' },
      { completed_at: '2026-10-05T01:00:00Z' }, { completed_at: '2026-10-04T22:59:59Z' },
      { completed_at: null }, { completed_at: 'invalid' }, { completed_at: '2026-11-30T00:00:00Z' },
    ], Date.parse('2026-11-25T12:00:00Z'));
    assert.equal(weeks.length, 8); assert.equal(weeks[0].start, '2026-10-05');
    assert.equal(weeks[7].start, '2026-11-23'); assert.equal(weeks[7].current, true);
    assert.deepEqual(tidy(weeks.map(week => week.count)), [1, 0, 0, 0, 0, 0, 1, 2]);
  });
});
for (const [zone, boundary, now] of [
  ['Europe/Dublin', '2026-03-29T23:00:00Z', '2026-03-30T12:00:00Z'],
  ['Europe/Dublin', '2026-10-26T00:00:00Z', '2026-10-26T12:00:00Z'],
  ['America/New_York', '2026-03-09T04:00:00Z', '2026-03-09T12:00:00Z'],
  ['Pacific/Auckland', '2026-11-22T11:00:00Z', '2026-11-23T12:00:00Z'],
  ['America/Los_Angeles', '2026-12-28T08:00:00Z', '2027-01-03T12:00:00Z'],
]) test('Local Monday boundaries across DST and year changes: ' + zone + ' ' + boundary, () => withZone(zone, () => {
  const weeks = calculator().activityWeeks([{ completed_at: boundary },
    { completed_at: new Date(Date.parse(boundary) - 1).toISOString() }], Date.parse(now));
  assert.equal(weeks[6].count, 1); assert.equal(weeks[7].count, 1);
}));
test('Progress parser sorts sessions, normalizes names and preserves zero kg', () => {
  const api = calculator(), payload = data(); payload.exercises[0].name = 'benchpress';
  const parsed = api.progressData(payload);
  assert.deepEqual(tidy(parsed.exercises.map(item => item.name)), ['BENCHPRESS', 'PUSHUP', 'SQUAT']);
  assert.deepEqual(tidy(parsed.exercises[0].points.map(point => point.max_weight)), [40, 42.5, 45.5]);
  assert.equal(parsed.exercises[1].points[0].max_weight, 0);
  for (const weight of [0, 1, 100, 1000]) assert.ok(api.lineGeometry([{ max_weight: weight }], 256)
    .every(point => Number.isFinite(point.x) && point.y >= 20 && point.y <= 180));
  assert.throws(() => api.progressData({}));
  assert.throws(() => api.progressData({ completed_workouts: [], exercises: data().exercises }));
});
test('Progress waits for verified auth, then makes a single authenticated read', async () => {
  const f = setup(), auth = deferred(), pending = deferred();
  f.handleRequest = () => auth.promise; f.handleProgressRequest = () => pending.promise;
  const screen = await f.restore('workout-progress');
  assert.equal(f.progressRequests.length, 0); assert.match(screen.text(), /Checking your session/);
  auth.resolve(response(200, { user: f.user })); await settle();
  assert.match(screen.text(), /Loading workout progress/);
  const call = f.progressRequests[0];
  assert.equal(call.url, 'https://backend.invalid/api/workouts/progress');
  assert.equal(call.method, 'GET'); assert.equal(call.body, undefined);
  assert.equal(call.headers.Authorization, 'Bearer synthetic-token');
  pending.resolve(response(200, data())); await settle();
  assert.equal(screen.nodes().filter(node => node.props?.testID?.startsWith('activity-bar-')).length, 8);
  screen.blur(); assert.equal(f.timers.size, 0);
});
test('Exercise filtering, exact point values, zero kg and missing performed sets work', async () => {
  const f = setup(), screen = await f.restore('workout-progress');
  assert.match(screen.text(), /45.5 kg/);
  screen.button('16 Nov 2026: 40 kg').onPress(); await settle();
  screen.button('View selected workout').onPress();
  assert.deepEqual(tidy(screen.routes.at(-1)), { pathname: '/workouts', params: { workoutId: uuid(1) } });
  screen.button('Select exercise PUSHUP').onPress(); await settle();
  assert.match(screen.text(), /no external weight/); assert.doesNotMatch(screen.text(), /45.5 kg/);
  assert.equal(screen.button('Select exercise PUSHUP').accessibilityState.selected, true);
  screen.button('Select exercise SQUAT').onPress(); await settle();
  assert.match(screen.text(), /No performed sets for SQUAT|Planned template sets do not count/);
  assert.equal(f.progressRequests.length, 1); screen.blur();
});
for (const empty of [true, false]) test('Useful empty/single-point strength state: ' + empty, async () => {
  const f = setup(), payload = data();
  if (empty) { payload.completed_workouts = []; payload.exercises = []; }
  else payload.exercises = [{ name: 'SQUAT', points: [{ workout_id: uuid(1),
    completed_at: payload.completed_workouts[0].completed_at, max_weight: 0 }] }];
  f.handleProgressRequest = async () => response(200, payload);
  const screen = await f.restore('workout-progress');
  assert.match(screen.text(), empty ? /No completed workouts in these eight weeks/ : /One session recorded/);
  assert.match(screen.text(), empty ? /Your strength history starts with a set/ : /no external weight/);
  screen.blur();
});
test('Counts beyond 50 workouts and refreshed weight corrections are shown accurately', async () => {
  const f = setup(); f.handleProgressRequest = async () => response(200, {
    completed_workouts: Array.from({ length: 61 }, (_, i) => ({ id: uuid(i + 1), completed_at: '2026-11-23T12:00:00Z' })), exercises: [],
  });
  const screen = await f.restore('workout-progress'); assert.match(screen.text(), /61\s+completed this week/);
  f.handleProgressRequest = async () => response(200, data());
  screen.button('Refresh progress').onPress(); await settle(); assert.match(screen.text(), /45.5 kg/); screen.blur();
});
for (const failure of [500, 429, 'network', 'malformed']) test('Progress handles ' + failure + ' and retries', async () => {
  const f = setup(), stored = f.raw;
  f.handleProgressRequest = async () => {
    if (failure === 'network') throw new Error('Offline');
    return response(failure === 'malformed' ? 200 : failure, {});
  };
  const screen = await f.restore('workout-progress');
  assert.match(screen.text(), failure === 429 ? /Too many/ : /Unable to load workout progress/);
  assert.equal(f.raw, stored);
  f.handleProgressRequest = async () => response(200, data());
  screen.button('Retry loading progress').onPress(); await settle();
  assert.match(screen.text(), /45.5 kg/); assert.equal(f.progressRequests.length, 2); screen.blur();
});
test('An abort-ignoring request times out, permits retry and cannot apply late data', async () => {
  const f = setup(), pending = deferred(); f.handleProgressRequest = () => pending.promise;
  const screen = await f.restore('workout-progress'), call = f.progressRequests[0];
  await f.advance(10_000); assert.equal(call.signal.aborted, true);
  assert.match(screen.text(), /Unable to load workout progress/);
  f.handleProgressRequest = async () => response(200, { completed_workouts: [], exercises: [] });
  screen.button('Retry loading progress').onPress(); await settle();
  pending.resolve(response(200, data())); await settle();
  assert.doesNotMatch(screen.text(), /45.5 kg/); screen.blur(); assert.equal(f.timers.size, 0);
});
test('Repeated progress 401 after successful verification stops and allows manual retry', async () => {
  const f = setup(); f.handleProgressRequest = async () => response(401);
  const screen = await f.restore('workout-progress'); await settle();
  assert.equal(f.progressRequests.length, 2); assert.equal(f.requests.length, 2);
  screen.button('Retry loading progress'); assert.ok(f.raw);
  f.handleProgressRequest = async () => response(200, data());
  screen.button('Retry loading progress').onPress(); await settle(); assert.match(screen.text(), /45.5 kg/); screen.blur();
});
for (const action of ['logout', 'expiry']) test('Late progress cannot reappear after ' + action, async () => {
  const f = setup(), pending = deferred(); f.handleProgressRequest = () => pending.promise;
  const screen = await f.restore('workout-progress'), call = f.progressRequests[0];
  if (action === 'logout') { f.handleRequest = async () => response(204); await screen.button('Log out').onPress(); await settle(); }
  else await f.advance(60_000);
  assert.equal(call.signal.aborted, true); assert.equal(f.raw, null);
  assert.equal(screen.routes.at(-1), action === 'logout' ? '/' : '/login');
  pending.resolve(response(200, data())); await settle(); assert.doesNotMatch(screen.text(), /45.5 kg|Weekly workout activity/);
  screen.blur(); assert.equal(f.timers.size, 0);
});
test('Late data from the old account cannot overwrite a replacement login', async () => {
  const f = setup(), pending = deferred(); f.handleProgressRequest = () => pending.promise;
  const screen = await f.restore('workout-progress'), old = f.progressRequests[0];
  f.user = { id: 'new-user', email: 'new@example.com' };
  await f.api.saveSession({ ...f.saved(), access_token: 'replacement-token', user: f.user });
  f.handleProgressRequest = async () => response(200, { completed_workouts: [], exercises: [] });
  screen.appState('active'); await settle(); assert.equal(old.signal.aborted, true);
  assert.equal(f.progressRequests.at(-1).headers.Authorization, 'Bearer replacement-token');
  pending.resolve(response(200, data())); await settle(); assert.doesNotMatch(screen.text(), /BENCHPRESS|45.5 kg/);
  assert.deepEqual(screen.routes, []); screen.blur();
});
for (const [width, fontScale, layout] of [[320, 1, 'stacked'], [390, 1, 'stacked'], [1100, 1, 'wide'], [1100, 1.8, 'stacked']]) {
  test('Responsive progress at ' + width + 'px and font scale ' + fontScale, async () => {
    const f = setup(); f.viewport.width = width; f.viewport.fontScale = fontScale;
    const screen = await f.restore('workout-progress');
    assert.ok(screen.nodes().find(node => node.props?.testID === 'progress-' + layout));
    assert.equal(screen.nodes().filter(node => ['weekly-chart', 'strength-chart'].includes(node.props?.testID)).length, 2);
    assert.doesNotMatch(screen.text(), /NaN|Infinity|undefined/);
    screen.button('Select exercise BENCHPRESS'); screen.button('Refresh progress'); screen.blur();
  });
}
test('Dashboard opens Progress and its return control dismisses back without duplicate Dashboard entries', async () => {
  const f = setup(), router = createRouter(['/dashboard']), dashboard = await f.restore('dashboard', router);
  dashboard.button('Workout Progress').onPress(); assert.deepEqual(router.stack, ['/dashboard', '/workout-progress']); dashboard.blur();
  const screen = await f.restore('workout-progress', router);
  screen.button('Back to Dashboard').onPress(); assert.deepEqual(router.stack, ['/dashboard']); screen.blur();
});

test('An open progress screen rolls its weeks forward at local Monday midnight', async () => {
  const previous = process.env.TZ; process.env.TZ = 'Europe/Dublin';
  const f = setup(); f.now = Date.parse('2026-11-22T23:59:59Z');
  f.raw = JSON.stringify({ ...f.saved(), expires_at: f.now / 1000 + 120 });
  let screen;
  try {
    screen = await f.restore('workout-progress');
    let bars = screen.nodes().filter(node => node.props?.testID?.startsWith('activity-bar-'));
    assert.equal(bars.at(-1).props.testID, 'activity-bar-2026-11-16');
    await f.advance(1_100);
    bars = screen.nodes().filter(node => node.props?.testID?.startsWith('activity-bar-'));
    assert.equal(bars.at(-1).props.testID, 'activity-bar-2026-11-23');
    assert.equal(f.progressRequests.length, 1);
  } finally {
    screen?.blur();
    if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous;
  }
});
for (const invalid of ['missing', 'expired', 'revoked']) test('Progress blocks a ' + invalid + ' login before data access', async () => {
  const f = setup();
  if (invalid === 'missing') f.raw = null;
  if (invalid === 'expired') f.raw = JSON.stringify({ ...f.saved(), expires_at: 1 });
  if (invalid === 'revoked') f.handleRequest = async () => response(401);
  const screen = await f.restore('workout-progress');
  assert.deepEqual(screen.routes, ['/login']); assert.equal(f.progressRequests.length, 0);
  assert.doesNotMatch(screen.text(), /Weekly workout activity/); screen.blur();
});
