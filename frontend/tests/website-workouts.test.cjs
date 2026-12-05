const { test, assert, fixture, response, deferred, flush } = require('./helpers/frontend.cjs');
const uuid = n => '00000000-0000-0000-0000-' + String(n).padStart(12, '0');
const settle = async () => { await flush(); await flush(); };

function progressData() {
  const completed_workouts = [1, 2].map(n => ({ id: uuid(n), completed_at: `2026-11-${n === 1 ? '20' : '23'}T12:00:00Z` }));
  return { completed_workouts, exercises: [
    { name: 'BENCHPRESS', points: completed_workouts.map((item, index) => ({
      workout_id: item.id, completed_at: item.completed_at, max_weight: 40 + index * 5,
    })) },
    { name: 'PUSHUP', points: [{ workout_id: uuid(2), completed_at: completed_workouts[1].completed_at, max_weight: 0 }] },
  ] };
}

function setup() {
  const f = fixture();
  f.now = Date.parse('2026-11-25T12:00:00Z');
  f.raw = JSON.stringify(f.saved());
  f.handleProgressRequest = async () => response(200, progressData());
  f.handleWorkoutRequest = async () => response(200, { workouts: [
    { id: uuid(3), started_at: '2026-11-24T12:00:00Z', completed_at: null },
    { id: uuid(2), started_at: '2026-11-23T11:00:00Z', completed_at: '2026-11-23T12:00:00Z' },
  ] });
  return f;
}

test('Main workouts shows real strength and weekly charts, and selected points open their session', async () => {
  const f = setup(), screen = await f.restore('workouts');
  await settle();
  assert.equal(f.progressRequests.length, 1);
  assert.equal(f.progressRequests[0].headers.Authorization, 'Bearer synthetic-token');
  assert.equal(screen.nodes().filter(n => n.props?.testID === 'strength-chart').length, 1);
  assert.equal(screen.nodes().filter(n => n.props?.testID === 'weekly-chart').length, 1);
  assert.match(screen.text(), /45 kg/);
  screen.button('Select exercise PUSHUP').onPress(); await settle();
  assert.match(screen.text(), /no external weight/);
  screen.button('Select exercise BENCHPRESS').onPress(); await settle();
  screen.button('20 Nov 2026: 40 kg').onPress(); await settle();
  screen.button('View selected workout').onPress();
  assert.deepEqual(JSON.parse(JSON.stringify(screen.routes.at(-1))), { pathname: '/workouts', params: { workoutId: uuid(1) } });
  screen.blur();
});

test('History filters distinguish ongoing sessions from completed sessions', async () => {
  const f = setup(), screen = await f.restore('workouts');
  await settle();
  assert.equal(screen.buttons().filter(b => b.title === 'Resume workout').length, 1);
  assert.equal(screen.buttons().filter(b => b.title === 'View details').length, 1);
  screen.button('Show in progress').onPress(); await settle();
  assert.equal(screen.buttons().filter(b => b.title === 'View details').length, 0);
  screen.button('Resume workout');
  screen.button('Show completed').onPress(); await settle();
  assert.equal(screen.buttons().filter(b => b.title === 'Resume workout').length, 0);
  screen.button('View details');
  screen.button('Show all sessions').onPress(); await settle();
  assert.equal(screen.buttons().filter(b => ['Resume workout', 'View details'].includes(b.title)).length, 2);
  screen.blur();
});

test('A failed graph request leaves workout history and starting a session available', async () => {
  const f = setup(); f.handleProgressRequest = async () => response(503);
  const screen = await f.restore('workouts'); await settle();
  assert.match(screen.text(), /Unable to load workout progress/);
  assert.equal(screen.button('Start workout').disabled, false);
  screen.button('Resume workout');
  f.handleProgressRequest = async () => response(200, progressData());
  screen.button('Retry loading progress').onPress(); await settle();
  assert.match(screen.text(), /45 kg/);
  screen.blur();
});

test('Workouts does not fetch strength history before session verification', async () => {
  const f = setup(), authentication = deferred(); f.handleRequest = () => authentication.promise;
  const screen = await f.restore('workouts');
  assert.equal(f.progressRequests.length, 0);
  assert.doesNotMatch(screen.text(), /Strength progression/);
  authentication.resolve(response(200, { user: f.user })); await settle();
  assert.equal(f.progressRequests.length, 1);
  screen.blur();
});

for (const [width, fontScale, layout] of [[360, 1, 'stacked'], [1280, 1, 'wide'], [1280, 1.8, 'stacked']]) {
  test(`Workouts keeps its graph and history usable at ${width}px and font scale ${fontScale}`, async () => {
    const f = setup(); f.viewport.width = width; f.viewport.fontScale = fontScale;
    const screen = await f.restore('workouts'); await settle();
    assert.ok(screen.nodes().some(n => n.props?.testID === 'workouts-' + layout));
    screen.button('Select exercise BENCHPRESS'); screen.button('Resume workout');
    assert.doesNotMatch(screen.text(), /NaN|undefined|Infinity/);
    screen.blur();
  });
}

test('Custom workouts retains the original five bottom tabs and navy app header', async () => {
  const f=setup(), screen=await f.restore('workouts');
  await settle();
  assert.deepEqual(Array.from(screen.tabs(), tab => tab.title), ['Home','Workouts','Budget','Profile','Info']);
  assert.equal(screen.routeOptions('food-log').href,null);
  assert.equal(screen.routeOptions('aisupportbot').href,null);
  assert.equal(screen.navigatorOptions().screenOptions.headerShown,undefined);
  assert.ok(screen.nodes().some(n=>n.props?.testID==='strength-chart'));
  screen.tab('Home').onPress();
  assert.equal(screen.routes.at(-1),'/dashboard');
  screen.blur();
});

test('AI bubble opens the coach from every signed-in page without changing the bottom tabs', async () => {
  const f=setup(), screen=await f.restore('workouts');await settle();
  for(const name of ['dashboard','workouts','budget','profile','info','workout-progress','treat-roulette','food-log','bmrcalculator','aisupportbot']) {
    const shortcut=screen.routeOptions(name).headerRight();
    assert.equal(shortcut.props.accessibilityLabel,'Open AI Fitness Coach');
    shortcut.props.onPress();
    assert.equal(screen.routes.at(-1),'/aisupportbot');
  }
  for(const name of ['index','login','signup']) assert.equal(screen.routeOptions(name).headerShown,false);
  assert.deepEqual(Array.from(screen.tabs(),tab=>tab.title),['Home','Workouts','Budget','Profile','Info']);
  screen.blur();
});
