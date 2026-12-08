const { test, assert, fixture, response, deferred, flush } = require('./helpers/frontend.cjs');
const uuid = value => '00000000-0000-0000-0000-' + String(value).padStart(12, '0');
const clone = value => JSON.parse(JSON.stringify(value));
function row(f, number = 1, extras = {}) {
  return { id: uuid(number), user_id: f.user.id, started_at: '2026-11-20T10:00:00Z',
    completed_at: null, workout_exercises: [], ...extras };
}
function exercise(number = 10, order = 1, sets = []) {
  return { id: uuid(number), exercise_name: 'BENCHPRESS', exercise_order: order, workout_sets: sets };
}
function set(number = 20, order = 1) {
  return { id: uuid(number), set_number: order, reps: 10, weight: 40 };
}
function server(f, initial = []) {
  const rows = new Map(initial.map(item => [item.id, clone(item)]));
  let nextId = 100;
  const reply = (status, body) => response(status, clone(body));
  const handler = async (url, options) => {
    const parts = url.split('/api/workouts')[1].split('/').filter(Boolean);
    const body = options.body ? JSON.parse(options.body) : {};
    if (parts.length === 0) {
      if (options.method === 'GET') return reply(200, { workouts: [...rows.values()]
        .filter(item => item.user_id === f.user.id)
        .sort((a, b) => b.started_at.localeCompare(a.started_at) || b.id.localeCompare(a.id))
        .slice(0, 50).map(({ id, started_at, completed_at }) => ({ id, started_at, completed_at })) });
      const item = row(f, nextId++);
      rows.set(item.id, item);
      const { workout_exercises, ...summary } = item;
      return reply(201, summary);
    }
    const item = rows.get(parts[0]);
    if (!item || item.user_id !== f.user.id) return reply(404, { error: 'Workout not found.' });
    if (options.method === 'DELETE') {
      rows.delete(item.id);
      return { status: 204, json() { throw new Error('204 has no JSON body'); } };
    }
    if (options.method === 'GET') {
      const { user_id, ...detail } = item;
      return reply(200, detail);
    }
    if (options.method === 'PATCH' && parts[1] === 'exercises') {
      const target = item.workout_exercises.find(value => value.id === parts[2]);
      if (!target) return reply(404, { error: 'Exercise not found.' });
      if (parts.length === 3) {
        target.exercise_name = body.exerciseName.toUpperCase();
        const { workout_sets, ...saved } = target;
        return reply(200, { ...saved, workout_id: item.id });
      }
      const saved = target.workout_sets.find(value => value.id === parts[4]);
      if (!saved) return reply(404, { error: 'Set not found.' });
      Object.assign(saved, body);
      return reply(200, { ...saved, workout_exercise_id: target.id });
    }
    if (item.completed_at) return reply(409, { error: 'Workout is already completed.' });
    if (parts[1] === 'complete') {
      item.completed_at = '2026-11-20T11:00:00Z';
      const { workout_exercises, ...summary } = item;
      return reply(200, summary);
    }
    if (parts.length === 2) {
      if (item.workout_exercises.some(value => value.exercise_order === body.exerciseOrder)) {
        return reply(409, { error: 'Exercise order already exists for this workout.' });
      }
      const value = { id: uuid(nextId++), exercise_name: body.exerciseName.toUpperCase(),
        exercise_order: body.exerciseOrder, workout_sets: [] };
      item.workout_exercises.push(value);
      return reply(201, { ...value, workout_id: item.id });
    }
    const target = item.workout_exercises.find(value => value.id === parts[2]);
    if (!target) return reply(404, { error: 'Exercise not found.' });
    if (target.workout_sets.some(value => value.set_number === body.setNumber)) {
      return reply(409, { error: 'Set number already exists for this exercise.' });
    }
    const value = { id: uuid(nextId++), set_number: body.setNumber, reps: body.reps, weight: body.weight };
    target.workout_sets.push(value);
    return reply(201, { ...value, workout_exercise_id: target.id });
  };
  f.handleWorkoutRequest = handler;
  return { rows, handler };
}
async function workoutFixture(extras = {}, platform = 'web') {
  const f = fixture(platform); f.raw = JSON.stringify(f.saved());
  const initial = row(f, 1, extras), store = server(f, [initial]);
  const screen = await f.restore('workouts', undefined, { workoutId: initial.id });
  return { f, screen, store, workoutId: initial.id };
}

test('Pressing Workouts while viewing a session always returns to the history page', async () => {
  const { screen, f } = await workoutFixture();
  assert.ok(screen.params().workoutId);
  screen.tab('Workouts').onPress(); await flush(); await flush();
  assert.equal(screen.params().workoutId, undefined);
  assert.match(screen.text(), /Recent workouts/);
  assert.equal(screen.button('Start workout').disabled, false);
  screen.tab('Workouts').onPress(); await flush();
  assert.equal(screen.params().workoutId, undefined);
  assert.equal(writes(f).length, 0);
  screen.blur();
});

test('The installed Expo tab router clears the stored workout ID from another tab and on reselection', () => {
  const { TabRouter } = require('../node_modules/expo-router/build/react-navigation/routers/TabRouter.js');
  const router = TabRouter({ backBehavior: 'history' });
  const options = { routeNames: ['dashboard','workouts','profile'], routeParamList: {}, routeGetIdList: {} };
  let state = router.getInitialState(options);
  const navigate = (name, params) => { state = router.getStateForAction(state, { type: 'NAVIGATE', payload: { name, params } }, options); };
  const screen = fixture().screen('workouts');
  const listener = screen.tabListeners('Workouts', { navigate });
  for (const away of [false, true]) {
    navigate('workouts', { workoutId: uuid(1) });
    if (away) navigate('profile');
    let prevented = false;
    listener.tabPress({ preventDefault() { prevented = true; } });
    assert.equal(prevented, true);
    assert.equal(state.routes[state.index].name, 'workouts');
    assert.equal(state.routes[state.index].params?.workoutId, undefined);
  }
});
const writes = f => f.workoutRequests.filter(call => call.method !== 'GET');
const hasButton = (screen, title) => screen.buttons().some(button => (button.accessibilityLabel ?? button.title) === title);

test('History waits for authentication and renders server order, statuses and the 50-session limit', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved());
  const auth = deferred(), data = deferred();
  f.handleRequest = () => auth.promise; f.handleWorkoutRequest = () => data.promise;
  const screen = await f.restore('workouts');
  assert.equal(f.workoutRequests.length, 0);
  auth.resolve(response(200, { user: f.user })); await flush();
  assert.match(screen.text(), /Loading workouts/);
  data.resolve(response(200, { workouts: [
    { id: uuid(2), started_at: '2026-11-21T10:00:00Z', completed_at: null },
    { id: uuid(1), started_at: '2026-11-20T10:00:00Z', completed_at: '2026-11-20T11:00:00Z' },
  ] })); await flush();
  assert.match(screen.text(), /Ongoing/); assert.match(screen.text(), /Completed/);
  assert.match(screen.text(), /up to 50/); assert.match(screen.text(), /Older sessions/);
  assert.deepEqual(screen.buttons().map(button => button.accessibilityLabel ?? button.title).filter(label => /Resume workout|View details/.test(label)),
    ['Resume workout', 'View details']);
  assert.equal(f.workoutRequests[0].headers.Authorization, 'Bearer synthetic-token');
  screen.blur();
});

test('Empty history is friendly and Start workout opens a URL-addressable active session', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved()); const store = server(f);
  const screen = await f.restore('workouts');
  assert.match(screen.text(), /No workouts yet/);
  await screen.button('Start workout').onPress(); await flush();
  const id = screen.params().workoutId;
  assert.ok(store.rows.has(id));
  assert.match(screen.text(), /Ongoing workout/);
  assert.match(screen.text(), /No exercises recorded/);
  assert.deepEqual(JSON.parse(writes(f)[0].body), {});
  assert.equal(writes(f)[0].headers.Authorization, 'Bearer synthetic-token');
  screen.blur();
});

test('A complete workout journey saves exercises and numeric sets, completes, returns to history and reopens', async () => {
  const { f, screen, store, workoutId } = await workoutFixture();
  screen.field('Exercise name').onChangeText('BenchPress');
  await screen.button('Add exercise').onPress(); await flush();
  assert.match(screen.text(), /1. BENCHPRESS/);
  assert.equal(screen.field('Exercise name').value, '');
  assert.deepEqual(JSON.parse(writes(f)[0].body), { exerciseName: 'BenchPress', exerciseOrder: 1 });
  screen.field('Reps (1. BENCHPRESS)').onChangeText('12');
  screen.field('Weight in kg (1. BENCHPRESS)').onChangeText('42.5');
  await screen.button('Save set (1. BENCHPRESS)').onPress(); await flush();
  assert.match(screen.text(), /Set 1: 12 reps at 42.5 kg/);
  assert.deepEqual(JSON.parse(writes(f)[1].body), { setNumber: 1, reps: 12, weight: 42.5 });
  assert.equal(screen.field('Reps (1. BENCHPRESS)').value, '');
  await screen.button('Complete workout').onPress(); await flush();
  assert.match(screen.text(), /You can still edit/); assert.match(screen.text(), /Workout completed/);
  assert.equal(hasButton(screen, 'Add exercise'), false);
  assert.equal(hasButton(screen, 'Complete workout'), false);
  assert.equal(hasButton(screen, 'Save set (1. BENCHPRESS)'), false);
  assert.ok(store.rows.get(workoutId).completed_at);
  screen.button('Workout history').onPress(); await flush();
  assert.match(screen.text(), /Recent workouts/);
  screen.button('View details').onPress(); await flush();
  assert.match(screen.text(), /Set 1: 12 reps at 42.5 kg/);
  assert.match(screen.text(), /You can still edit/);
  assert.equal(writes(f).length, 3);
  screen.blur();
  const reopened = await f.restore('workouts', undefined, { workoutId });
  assert.match(reopened.text(), /You can still edit/);
  assert.match(reopened.text(), /Set 1: 12 reps at 42.5 kg/);
  reopened.blur();
});

test('Unfinished history entries can be resumed after another login', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved());
  server(f, [row(f, 1, { workout_exercises: [exercise()] })]);
  const screen = await f.restore('workouts');
  screen.button('Resume workout').onPress(); await flush();
  assert.equal(screen.params().workoutId, uuid(1));
  assert.match(screen.text(), /BENCHPRESS/);
  screen.blur();
  await f.api.clearSession();
  await f.api.saveSession({ ...f.saved(), access_token: 'next-login-token' });
  const reopened = await f.restore('workouts', undefined, { workoutId: uuid(1) });
  assert.match(reopened.text(), /Ongoing workout/);
  assert.equal(reopened.field('Exercise name').editable, true);
  reopened.blur();
});

test('Detail sorts nested exercise and set positions before displaying them', async () => {
  const { screen } = await workoutFixture({
    workout_exercises: [exercise(11, 2), exercise(10, 1, [set(21, 2), set(20, 1)])],
  });
  const text = screen.text();
  assert.ok(text.indexOf('1. BENCHPRESS') < text.indexOf('2. BENCHPRESS'));
  assert.ok(text.indexOf('Set 1:') < text.indexOf('Set 2:'));
  screen.blur();
});

for (const name of ['', 'Bench Press', 'Squat2', 'Pull-up']) {
  test('Exercise validation blocks unsupported name: ' + name, async () => {
    const { f, screen } = await workoutFixture();
    screen.field('Exercise name').onChangeText(name);
    await screen.button('Add exercise').onPress();
    assert.match(screen.text(), /letters only/); assert.equal(writes(f).length, 0);
    screen.blur();
  });
}
for (const [field, value] of [['Reps', '0'], ['Reps', '2.5'], ['Reps', '2147483648'], ['Reps', ''], ['Weight in kg', '-1'], ['Weight in kg', 'Infinity'], ['Weight in kg', '']]) {
  test('Set validation blocks ' + field + ': ' + value, async () => {
    const { f, screen } = await workoutFixture({ workout_exercises: [exercise()] });
    screen.field('Reps (1. BENCHPRESS)').onChangeText('10');
    screen.field(field + ' (1. BENCHPRESS)').onChangeText(value);
    await screen.button('Save set (1. BENCHPRESS)').onPress();
    assert.match(screen.text(), /positive whole number|greater than or equal to zero/);
    assert.equal(writes(f).length, 0); screen.blur();
  });
}

test('Exercise/set positions continue after the highest recorded order and zero kg is supported', async () => {
  const { f, screen } = await workoutFixture({ workout_exercises: [exercise(10, 3, [set(20, 4)])] });
  screen.field('Reps (3. BENCHPRESS)').onChangeText('5');
  screen.field('Weight in kg (3. BENCHPRESS)').onChangeText('0');
  await screen.button('Save set (3. BENCHPRESS)').onPress(); await flush();
  assert.deepEqual(JSON.parse(writes(f)[0].body), { setNumber: 5, reps: 5, weight: 0 });
  screen.field('Exercise name').onChangeText('Squat');
  await screen.button('Add exercise').onPress(); await flush();
  assert.equal(JSON.parse(writes(f)[1].body).exerciseOrder, 4);
  screen.blur();
});

for (const status of [400, 429, 500]) {
  test('An exercise save failure ' + status + ' preserves input and permits explicit retry', async () => {
    const { f, screen, store } = await workoutFixture();
    screen.field('Exercise name').onChangeText('Squat');
    f.handleWorkoutRequest = (url, options) => options.method === 'POST' ? response(status, { error: 'Unable to add exercise.' }) : store.handler(url, options);
    await screen.button('Add exercise').onPress(); await flush();
    assert.equal(screen.field('Exercise name').value, 'Squat');
    assert.match(screen.text(), /Unable to add exercise/);
    assert.equal(writes(f).length, 1);
    f.handleWorkoutRequest = store.handler;
    await screen.button('Add exercise').onPress(); await flush();
    assert.match(screen.text(), /1. SQUAT/);
    assert.equal(screen.field('Exercise name').value, '');
    screen.blur();
  });
}

test('409 reloads competing changes and retains an unsaved exercise name', async () => {
  const { f, screen, store, workoutId } = await workoutFixture();
  screen.field('Exercise name').onChangeText('Squat');
  f.handleWorkoutRequest = async (url, options) => {
    if (options.method === 'POST') {
      store.rows.get(workoutId).workout_exercises.push(exercise());
      return response(409, { error: 'Exercise order already exists for this workout.' });
    }
    return store.handler(url, options);
  };
  await screen.button('Add exercise').onPress(); await flush();
  assert.match(screen.text(), /BENCHPRESS/);
  assert.equal(screen.field('Exercise name').value, 'Squat');
  assert.match(screen.text(), /Exercise order already exists/);
  f.handleWorkoutRequest = store.handler;
  await screen.button('Add exercise').onPress(); await flush();
  assert.equal(JSON.parse(writes(f)[1].body).exerciseOrder, 2);
  assert.match(screen.text(), /2. SQUAT/);
  screen.blur();
});

for (const operation of ['exercise', 'set', 'complete']) {
  test('Lost ' + operation + ' response is reconciled without repeating the write', async () => {
    const { f, screen, store } = await workoutFixture({ workout_exercises: operation === 'exercise' ? [] : [exercise()] });
    f.handleWorkoutRequest = async (url, options) => {
      const result = await store.handler(url, options);
      if (options.method !== 'GET') throw new Error('Response lost after commit');
      return result;
    };
    if (operation === 'exercise') {
      screen.field('Exercise name').onChangeText('Squat');
      await screen.button('Add exercise').onPress();
    } else if (operation === 'set') {
      screen.field('Reps (1. BENCHPRESS)').onChangeText('10');
      await screen.button('Save set (1. BENCHPRESS)').onPress();
    } else await screen.button('Complete workout').onPress();
    await flush();
    assert.equal(writes(f).length, 1);
    assert.match(screen.text(), /Exercise saved|Set saved|Workout completed/);
    if (operation === 'exercise') assert.equal(screen.field('Exercise name').value, '');
    if (operation === 'set') assert.equal(screen.field('Reps (1. BENCHPRESS)').value, '');
    if (operation === 'complete') assert.match(screen.text(), /You can still edit/);
    screen.blur();
  });
}

test('Lost start response refreshes history and warns before another start', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved()); const store = server(f);
  f.handleWorkoutRequest = async (url, options) => {
    const result = await store.handler(url, options);
    if (options.method === 'POST') throw new Error('Response lost');
    return result;
  };
  const screen = await f.restore('workouts');
  await screen.button('Start workout').onPress(); await flush();
  assert.equal(writes(f).length, 1);
  assert.match(screen.text(), /may have been started/);
  screen.button('Resume workout');
  assert.equal(screen.params().workoutId, undefined);
  screen.blur();
});

test('Unknown write outcome plus failed reload locks writes until manual reload reconciles it', async () => {
  const { f, screen, store } = await workoutFixture();
  screen.field('Exercise name').onChangeText('Squat');
  f.handleWorkoutRequest = async (url, options) => {
    if (options.method === 'POST') { await store.handler(url, options); throw new Error('Lost response'); }
    return response(500, { error: 'Unavailable' });
  };
  await screen.button('Add exercise').onPress(); await flush();
  assert.equal(screen.field('Exercise name').value, 'Squat');
  assert.equal(screen.button('Add exercise').disabled, true);
  assert.match(screen.text(), /Reload server data/);
  f.handleWorkoutRequest = store.handler;
  screen.button('Reload workout').onPress(); await flush();
  assert.match(screen.text(), /1. SQUAT/);
  assert.equal(screen.field('Exercise name').value, '');
  assert.equal(writes(f).length, 1);
  screen.blur();
});

test('A confirmed save with a failed refresh cannot cause a duplicate entry on retry', async () => {
  const { f, screen, store } = await workoutFixture();
  screen.field('Exercise name').onChangeText('Squat');
  f.handleWorkoutRequest = (url, options) => options.method === 'GET' ? response(500, {}) : store.handler(url, options);
  await screen.button('Add exercise').onPress(); await flush();
  assert.equal(screen.field('Exercise name').value, '');
  assert.equal(screen.button('Add exercise').disabled, true);
  assert.match(screen.text(), /Saved, but/);
  f.handleWorkoutRequest = store.handler;
  screen.button('Reload workout').onPress(); await flush();
  assert.match(screen.text(), /1. SQUAT/);
  assert.equal(writes(f).length, 1);
  screen.blur();
});

for (const operation of ['start', 'exercise', 'set', 'complete']) {
  test('Repeated button presses cannot duplicate a pending ' + operation + ' request', async () => {
    const f = fixture(); f.raw = JSON.stringify(f.saved());
    const store = server(f, [row(f, 1, { workout_exercises: [exercise()] })]);
    const screen = await f.restore('workouts', undefined, operation === 'start' ? {} : { workoutId: uuid(1) });
    if (operation === 'exercise') screen.field('Exercise name').onChangeText('Squat');
    if (operation === 'set') screen.field('Reps (1. BENCHPRESS)').onChangeText('10');
    const title = { start: 'Start workout', exercise: 'Add exercise', set: 'Save set (1. BENCHPRESS)', complete: 'Complete workout' }[operation];
    const pending = deferred(); f.handleWorkoutRequest = () => pending.promise;
    const press = screen.button(title).onPress;
    const first = press(); await flush();
    assert.equal(screen.button(title).disabled, true);
    await press();
    assert.equal(writes(f).length, 1);
    f.handleWorkoutRequest = store.handler;
    const call = writes(f)[0];
    pending.resolve(await store.handler(call.url, call)); await first; await flush();
    if (operation === 'complete') assert.match(screen.text(), /You can still edit/);
    screen.blur();
  });
}

for (const failure of [404, 500, 'network', 'malformed']) {
  test('Workout detail ' + failure + ' provides a safe reload path', async () => {
    const f = fixture(); f.raw = JSON.stringify(f.saved()); const store = server(f, [row(f)]);
    f.handleWorkoutRequest = async () => {
      if (failure === 'network') throw new Error('Offline');
      return response(failure === 'malformed' ? 200 : failure, failure === 'malformed' ? {} : { error: 'Workout unavailable.' });
    };
    const screen = await f.restore('workouts', undefined, { workoutId: uuid(1) });
    assert.equal(hasButton(screen, 'Add exercise'), false);
    assert.ok(screen.text().includes('unavailable') || screen.text().includes('Invalid') || screen.text().includes('Unable'));
    f.handleWorkoutRequest = store.handler;
    screen.button('Reload workout').onPress(); await flush();
    assert.match(screen.text(), /Ongoing workout/);
    screen.blur();
  });
}

test('A malformed workout URL never reaches a workout endpoint', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved());
  const screen = await f.restore('workouts', undefined, { workoutId: 'not-a-uuid' });
  assert.match(screen.text(), /Invalid workout link/);
  assert.equal(f.workoutRequests.length, 0);
  screen.blur();
});

test('Workout 401 uses shared session verification and does not loop', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved());
  f.handleWorkoutRequest = async () => response(401);
  const screen = await f.restore('workouts'); await flush();
  assert.equal(f.requests.length, 2);
  assert.equal(f.workoutRequests.length, 2);
  assert.equal(screen.button('Start workout').disabled, true);
  f.handleRequest = async () => response(401);
  screen.button('Refresh history').onPress(); await flush();
  assert.deepEqual(screen.routes, ['/login']); assert.equal(f.raw, null);
  assert.doesNotMatch(screen.text(), /Recent workouts/);
  screen.blur();
});

test('Pending workout data cannot reappear after logout', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved());
  const pending = deferred(); f.handleWorkoutRequest = () => pending.promise;
  const screen = await f.restore('workouts');
  const call = f.workoutRequests[0];
  f.handleRequest = async () => response(204);
  await screen.button('Log out').onPress(); await flush();
  assert.equal(call.signal.aborted, true);
  pending.resolve(response(200, { workouts: [row(f)] })); await flush();
  assert.doesNotMatch(screen.text(), /Recent workouts|Ongoing workout/);
  assert.equal(f.raw, null); assert.equal(f.timers.size, 0);
  screen.blur();
});

for (const method of ['GET', 'POST']) {
  test('A stale workout ' + method + ' cannot update a replacement account or navigate over it', async () => {
    const { f, screen, store } = await workoutFixture();
    const oldData = clone(store.rows.get(uuid(1)));
    const pending = deferred(); f.handleWorkoutRequest = () => pending.promise;
    let saving;
    if (method === 'POST') {
      screen.field('Exercise name').onChangeText('Squat');
      saving = screen.button('Add exercise').onPress();
    } else { screen.button('Reload workout').onPress(); }
    await flush();
    const oldCall = f.workoutRequests.at(-1);
    f.user = { id: 'second-user', email: 'second@example.com' };
    await f.api.saveSession({ ...f.saved(), access_token: 'new-token', user: f.user });
    f.handleWorkoutRequest = store.handler;
    screen.appState('active'); await flush();
    assert.equal(oldCall.signal.aborted, true);
    assert.equal(hasButton(screen, 'Add exercise'), false);
    pending.resolve(response(method === 'POST' ? 201 : 200, method === 'POST' ? { id: uuid(999) } : oldData));
    await saving; await flush();
    assert.equal(hasButton(screen, 'Add exercise'), false);
    assert.equal(JSON.parse(f.raw).access_token, 'new-token');
    screen.button('Workout history').onPress(); await flush();
    assert.match(screen.text(), /No workouts yet/);
    screen.blur();
  });
}

for (const failure of [500, 'network']) {
  test('History ' + failure + ' can be retried without starting a workout', async () => {
    const f = fixture(); f.raw = JSON.stringify(f.saved());
    f.handleWorkoutRequest = async () => {
      if (failure === 'network') throw new Error('Offline');
      return response(500, { error: 'Unable to retrieve workout history.' });
    };
    const screen = await f.restore('workouts');
    assert.equal(screen.button('Start workout').disabled, true);
    assert.match(screen.text(), /Unable/);
    server(f, [row(f)]);
    screen.button('Refresh history').onPress(); await flush();
    screen.button('Resume workout');
    assert.equal(screen.button('Start workout').disabled, false);
    assert.equal(writes(f).length, 0);
    screen.blur();
  });
}

test('A failed set save retains both numeric inputs for retry', async () => {
  const { f, screen, store } = await workoutFixture({ workout_exercises: [exercise()] });
  screen.field('Reps (1. BENCHPRESS)').onChangeText('9');
  screen.field('Weight in kg (1. BENCHPRESS)').onChangeText('32.5');
  f.handleWorkoutRequest = (url, options) => options.method === 'POST' ?
    response(500, { error: 'Unable to log set.' }) : store.handler(url, options);
  await screen.button('Save set (1. BENCHPRESS)').onPress(); await flush();
  assert.equal(screen.field('Reps (1. BENCHPRESS)').value, '9');
  assert.equal(screen.field('Weight in kg (1. BENCHPRESS)').value, '32.5');
  f.handleWorkoutRequest = store.handler;
  await screen.button('Save set (1. BENCHPRESS)').onPress(); await flush();
  assert.match(screen.text(), /Set 1: 9 reps at 32.5 kg/);
  screen.blur();
});

test('A completed-workout conflict removes additions and keeps corrections available', async () => {
  const { f, screen, store, workoutId } = await workoutFixture({ workout_exercises: [exercise()] });
  screen.field('Reps (1. BENCHPRESS)').onChangeText('10');
  store.rows.get(workoutId).completed_at = '2026-11-20T11:00:00Z';
  await screen.button('Save set (1. BENCHPRESS)').onPress(); await flush();
  assert.match(screen.text(), /You can still edit/);
  assert.equal(screen.button('Edit exercise (1. BENCHPRESS)').disabled, false);
  assert.equal(hasButton(screen, 'Add exercise'), false);
  assert.equal(hasButton(screen, 'Complete workout'), false);
  assert.equal(hasButton(screen, 'Save set (1. BENCHPRESS)'), false);
  assert.equal(writes(f).length, 1);
  screen.blur();
});

test('Workout request timeout releases controls and allows a fresh read', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved());
  f.handleWorkoutRequest = (url, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('Aborted')));
  });
  const screen = await f.restore('workouts');
  await f.advance(10_000);
  assert.match(screen.text(), /Unable to reach/);
  server(f);
  screen.button('Refresh history').onPress(); await flush();
  assert.equal(screen.button('Start workout').disabled, false);
  screen.blur(); assert.equal(f.timers.size, 0);
});

test('A late start response cannot navigate over a new login', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved()); const store = server(f);
  const screen = await f.restore('workouts');
  const pending = deferred(); f.handleWorkoutRequest = () => pending.promise;
  const saving = screen.button('Start workout').onPress(); await flush();
  const oldUser = f.user;
  f.user = { id: 'replacement-user', email: 'replacement@example.com' };
  await f.api.saveSession({ ...f.saved(), access_token: 'replacement-token', user: f.user });
  f.handleWorkoutRequest = store.handler;
  screen.appState('active'); await flush();
  pending.resolve(response(201, { id: uuid(999), user_id: oldUser.id,
    started_at: '2026-11-20T10:00:00Z', completed_at: null }));
  await saving; await flush();
  assert.deepEqual(screen.params(), {});
  assert.match(screen.text(), /No workouts yet/);
  assert.deepEqual(screen.routes, []);
  assert.equal(JSON.parse(f.raw).access_token, 'replacement-token');
  screen.blur();
});

for (const platform of ['web', 'ios']) {
  for (const completed of [false, true]) {
    test(`${platform}: corrections preserve IDs, positions and times in ${completed ? 'a completed' : 'an ongoing'} workout`, async () => {
      const completed_at = completed ? '2026-11-20T11:00:00Z' : null;
      const { f, screen, store, workoutId } = await workoutFixture({
        completed_at, workout_exercises: [exercise(10, 1, [set()])],
      }, platform);
      screen.button('Edit exercise (1. BENCHPRESS)').onPress();
      assert.equal(screen.field('New exercise name').value, 'BENCHPRESS');
      screen.field('New exercise name').onChangeText('Squat');
      await screen.button('Save exercise name').onPress(); await flush();
      assert.match(screen.text(), /1. SQUAT/);
      assert.equal(writes(f)[0].method, 'PATCH');
      assert.ok(writes(f)[0].url.endsWith(`/workouts/${workoutId}/exercises/${uuid(10)}`));
      assert.deepEqual(JSON.parse(writes(f)[0].body), { exerciseName: 'Squat' });

      screen.button('Edit set 1 (1. SQUAT)').onPress();
      assert.equal(screen.field('Edit reps').value, '10');
      assert.equal(screen.field('Edit weight in kg').value, '40');
      screen.field('Edit weight in kg').onChangeText('42.5');
      await screen.button('Save set changes').onPress(); await flush();
      assert.match(screen.text(), /Set 1: 10 reps at 42.5 kg/);
      assert.equal(writes(f)[1].method, 'PATCH');
      assert.ok(writes(f)[1].url.endsWith(`/exercises/${uuid(10)}/sets/${uuid(20)}`));
      assert.deepEqual(JSON.parse(writes(f)[1].body), { weight: 42.5 });
      const saved = store.rows.get(workoutId);
      assert.equal(saved.completed_at, completed_at);
      assert.equal(saved.started_at, '2026-11-20T10:00:00Z');
      assert.equal(saved.workout_exercises[0].id, uuid(10));
      assert.equal(saved.workout_exercises[0].workout_sets[0].id, uuid(20));
      assert.equal(saved.workout_exercises[0].workout_sets[0].set_number, 1);
      assert.equal(hasButton(screen, 'Add exercise'), !completed);
      screen.blur();
    });
  }
}

test('Cancel and unchanged set forms make no write, and only one editor is active', async () => {
  const { f, screen } = await workoutFixture({ workout_exercises: [exercise(10, 1, [set()])] });
  screen.button('Edit exercise (1. BENCHPRESS)').onPress();
  screen.field('New exercise name').onChangeText('Squat');
  assert.equal(screen.button('Edit set 1 (1. BENCHPRESS)').disabled, true);
  assert.equal(screen.button('Complete workout').disabled, true);
  screen.button('Cancel edit').onPress();
  assert.match(screen.text(), /1. BENCHPRESS/);
  screen.button('Edit set 1 (1. BENCHPRESS)').onPress();
  screen.field('Edit reps').onChangeText('8');
  screen.button('Cancel edit').onPress();
  screen.button('Edit set 1 (1. BENCHPRESS)').onPress();
  assert.equal(screen.field('Edit reps').value, '10');
  await screen.button('Save set changes').onPress(); await flush();
  assert.equal(writes(f).length, 0);
  assert.equal(hasButton(screen, 'Save set changes'), false);
  screen.blur();
});

test('Changing reps preserves a weight changed in another tab', async () => {
  const { f, screen, store, workoutId } = await workoutFixture({ workout_exercises: [exercise(10, 1, [set()])] });
  screen.button('Edit set 1 (1. BENCHPRESS)').onPress();
  screen.field('Edit reps').onChangeText('8');
  store.rows.get(workoutId).workout_exercises[0].workout_sets[0].weight = 50;
  await screen.button('Save set changes').onPress(); await flush();
  assert.deepEqual(JSON.parse(writes(f)[0].body), { reps: 8 });
  assert.match(screen.text(), /Set 1: 8 reps at 50 kg/);
  screen.blur();
});

for (const position of ['exercise', 'set']) {
  test(`A full database ${position} position range is blocked before sending a write`, async () => {
    const { f, screen } = await workoutFixture({ workout_exercises: [
      exercise(10, position === 'exercise' ? 2147483647 : 1, [set(20, position === 'set' ? 2147483647 : 1)]),
    ] });
    if (position === 'exercise') {
      screen.field('Exercise name').onChangeText('Squat');
      await screen.button('Add exercise').onPress();
    } else {
      screen.field('Reps (1. BENCHPRESS)').onChangeText('10');
      await screen.button('Save set (1. BENCHPRESS)').onPress();
    }
    assert.match(screen.text(), /No more .* positions/);
    assert.equal(writes(f).length, 0);
    screen.blur();
  });
}

for (const [field, value] of [
  ['New exercise name', ''], ['New exercise name', 'Bench Press'], ['New exercise name', 'Squat2'],
  ['Edit reps', '0'], ['Edit reps', '2.5'], ['Edit reps', '2147483648'], ['Edit reps', ''],
  ['Edit weight in kg', '-1'], ['Edit weight in kg', 'Infinity'], ['Edit weight in kg', ''],
]) {
  test(`Invalid correction ${field}: ${value} keeps the form and never sends a write`, async () => {
    const { f, screen } = await workoutFixture({ workout_exercises: [exercise(10, 1, [set()])] });
    const rename = field === 'New exercise name';
    screen.button(rename ? 'Edit exercise (1. BENCHPRESS)' : 'Edit set 1 (1. BENCHPRESS)').onPress();
    screen.field(field).onChangeText(value);
    await screen.button(rename ? 'Save exercise name' : 'Save set changes').onPress(); await flush();
    assert.match(screen.text(), /letters only|positive whole number|greater than or equal/);
    assert.equal(screen.field(field).value, value);
    assert.equal(writes(f).length, 0);
    screen.blur();
  });
}

for (const status of [400, 404, 500]) {
  test(`A rejected correction (${status}) preserves input for explicit retry`, async () => {
    const { f, screen, store } = await workoutFixture({ workout_exercises: [exercise(10, 1, [set()])] });
    screen.button('Edit set 1 (1. BENCHPRESS)').onPress();
    screen.field('Edit weight in kg').onChangeText('0');
    f.handleWorkoutRequest = (url, options) => options.method === 'PATCH'
      ? response(status, { error: 'Unable to update set.' }) : store.handler(url, options);
    await screen.button('Save set changes').onPress(); await flush();
    assert.equal(screen.field('Edit weight in kg').value, '0');
    assert.match(screen.text(), /Unable to update set/);
    f.handleWorkoutRequest = store.handler;
    await screen.button('Save set changes').onPress(); await flush();
    assert.match(screen.text(), /Set 1: 10 reps at 0 kg/);
    screen.blur();
  });
}

for (const kind of ['exercise', 'set']) {
  test(`Repeated save clicks send only one ${kind} correction`, async () => {
    const { f, screen, store } = await workoutFixture({ workout_exercises: [exercise(10, 1, [set()])] });
    const rename = kind === 'exercise';
    screen.button(rename ? 'Edit exercise (1. BENCHPRESS)' : 'Edit set 1 (1. BENCHPRESS)').onPress();
    screen.field(rename ? 'New exercise name' : 'Edit reps').onChangeText(rename ? 'Squat' : '8');
    const pending = deferred();
    f.handleWorkoutRequest = (url, options) => options.method === 'PATCH' ? pending.promise : store.handler(url, options);
    const title = rename ? 'Save exercise name' : 'Save set changes';
    const press = screen.button(title).onPress;
    const saving = press(); await flush();
    assert.equal(screen.button(title).disabled, true);
    assert.equal(screen.button('Cancel edit').disabled, true);
    assert.equal(screen.button('Complete workout').disabled, true);
    await press();
    assert.equal(writes(f).length, 1);
    const call = writes(f)[0];
    pending.resolve(await store.handler(call.url, call)); await saving; await flush();
    assert.match(screen.text(), rename ? /1. SQUAT/ : /Set 1: 8 reps/);
    screen.blur();
  });

  test(`A lost ${kind} correction response is reconciled without another PATCH`, async () => {
    const { f, screen, store } = await workoutFixture({ workout_exercises: [exercise(10, 1, [set()])] });
    const rename = kind === 'exercise';
    screen.button(rename ? 'Edit exercise (1. BENCHPRESS)' : 'Edit set 1 (1. BENCHPRESS)').onPress();
    screen.field(rename ? 'New exercise name' : 'Edit reps').onChangeText(rename ? 'Squat' : '8');
    f.handleWorkoutRequest = async (url, options) => {
      const result = await store.handler(url, options);
      if (options.method === 'PATCH') throw new Error('Response lost after commit');
      return result;
    };
    await screen.button(rename ? 'Save exercise name' : 'Save set changes').onPress(); await flush();
    assert.equal(writes(f).length, 1);
    assert.equal(hasButton(screen, 'Cancel edit'), false);
    assert.match(screen.text(), rename ? /Exercise saved/ : /Set saved/);
    screen.blur();
  });
}

test('An uncertain correction stays locked until reload confirms the saved fields', async () => {
  const { f, screen, store } = await workoutFixture({ workout_exercises: [exercise(10, 1, [set()])] });
  screen.button('Edit set 1 (1. BENCHPRESS)').onPress();
  screen.field('Edit reps').onChangeText('8');
  f.handleWorkoutRequest = async (url, options) => {
    if (options.method === 'PATCH') { await store.handler(url, options); throw new Error('Lost response'); }
    return response(500, {});
  };
  await screen.button('Save set changes').onPress(); await flush();
  assert.equal(screen.field('Edit reps').value, '8');
  assert.equal(screen.button('Save set changes').disabled, true);
  assert.equal(screen.button('Reload workout').disabled, false);
  f.handleWorkoutRequest = store.handler;
  screen.button('Reload workout').onPress(); await flush();
  assert.equal(hasButton(screen, 'Cancel edit'), false);
  assert.match(screen.text(), /Set 1: 8 reps at 40 kg/);
  assert.equal(writes(f).length, 1);
  screen.blur();
});

test('An entry removed while editing provides a cancel path after reload', async () => {
  const { f, screen, store, workoutId } = await workoutFixture({ workout_exercises: [exercise(10, 1, [set()])] });
  screen.button('Edit set 1 (1. BENCHPRESS)').onPress();
  screen.field('Edit reps').onChangeText('8');
  store.rows.get(workoutId).workout_exercises[0].workout_sets = [];
  await screen.button('Save set changes').onPress(); await flush();
  assert.match(screen.text(), /no longer available/);
  screen.button('Cancel edit').onPress();
  assert.equal(screen.button('Complete workout').disabled, false);
  assert.equal(writes(f).length, 1);
  screen.blur();
});

test('A workout that disappears during an edit still allows navigation to history', async () => {
  const { f, screen, store, workoutId } = await workoutFixture({ workout_exercises: [exercise(10, 1, [set()])] });
  screen.button('Edit set 1 (1. BENCHPRESS)').onPress();
  screen.field('Edit reps').onChangeText('8');
  store.rows.delete(workoutId);
  await screen.button('Save set changes').onPress(); await flush();
  assert.doesNotMatch(screen.text(), /BENCHPRESS|Set 1:/);
  assert.equal(screen.button('Workout history').disabled, false);
  assert.equal(screen.tab('Home').disabled, false);
  screen.button('Workout history').onPress(); await flush();
  assert.match(screen.text(), /No workouts yet/);
  screen.blur();
});

test('A late correction cannot restore the old account or its editor', async () => {
  const { f, screen, store } = await workoutFixture({ workout_exercises: [exercise(10, 1, [set()])] });
  screen.button('Edit set 1 (1. BENCHPRESS)').onPress();
  screen.field('Edit reps').onChangeText('8');
  const pending = deferred();
  f.handleWorkoutRequest = (url, options) => options.method === 'PATCH' ? pending.promise : store.handler(url, options);
  const saving = screen.button('Save set changes').onPress(); await flush();
  f.user = { id: 'replacement-user', email: 'replacement@example.com' };
  await f.api.saveSession({ ...f.saved(), access_token: 'replacement-token', user: f.user });
  screen.appState('active'); await flush();
  pending.resolve(response(200, { ...set(), reps: 8 }));
  await saving; await flush();
  assert.doesNotMatch(screen.text(), /BENCHPRESS|Set saved/);
  assert.equal(hasButton(screen, 'Save set changes'), false);
  assert.equal(JSON.parse(f.raw).access_token, 'replacement-token');
  assert.deepEqual(screen.routes, []);
  screen.blur();
});

for (const platform of ['web', 'ios']) {
  for (const completed of [false, true]) {
    test(`${platform}: ${completed ? 'deleting' : 'cancelling'} a workout requires confirmation and returns to history`, async () => {
      const { f, screen, store, workoutId } = await workoutFixture({
        completed_at: completed ? '2026-11-20T11:00:00Z' : null,
        workout_exercises: [exercise(10, 1, [set()])],
      }, platform);
      const action = completed ? 'Delete workout' : 'Cancel workout';
      const confirm = completed ? 'Confirm delete workout' : 'Confirm cancel workout';
      screen.button(action).onPress();
      assert.match(screen.text(), /cannot be undone.*Saved templates are kept/);
      assert.equal(writes(f).length, 0);
      screen.button('Keep workout').onPress();
      assert.equal(hasButton(screen, confirm), false);
      assert.equal(store.rows.has(workoutId), true);
      screen.button(action).onPress();
      await screen.button(confirm).onPress(); await flush();
      assert.equal(store.rows.has(workoutId), false);
      assert.equal(writes(f).length, 1);
      assert.equal(writes(f)[0].method, 'DELETE');
      assert.equal(writes(f)[0].body, undefined);
      assert.equal(writes(f)[0].headers.Authorization, 'Bearer synthetic-token');
      assert.deepEqual(screen.params(), {});
      assert.match(screen.text(), /No workouts yet/);
      screen.blur();
    });
  }
}

test('An active editor or pending save disables workout removal', async () => {
  const { f, screen, store } = await workoutFixture({ workout_exercises: [exercise(10, 1, [set()])] });
  screen.button('Edit set 1 (1. BENCHPRESS)').onPress();
  assert.equal(screen.button('Cancel workout').disabled, true);
  screen.button('Cancel edit').onPress();
  const gate = deferred();
  f.handleWorkoutRequest = (url, options) => options.method === 'POST' ? gate.promise : store.handler(url, options);
  screen.field('Reps (1. BENCHPRESS)').onChangeText('8');
  const saving = screen.button('Save set (1. BENCHPRESS)').onPress(); await flush();
  assert.equal(screen.button('Cancel workout').disabled, true);
  gate.resolve(response(400, { error: 'Example rejection' })); await saving;
  assert.equal(writes(f).filter(call => call.method === 'DELETE').length, 0);
  screen.blur();
});

test('Repeated removal confirmation sends only one DELETE', async () => {
  const { f, screen, store } = await workoutFixture();
  const gate = deferred();
  f.handleWorkoutRequest = (url, options) => options.method === 'DELETE' ? gate.promise : store.handler(url, options);
  screen.button('Cancel workout').onPress();
  const confirm = screen.button('Confirm cancel workout');
  const first = confirm.onPress(), second = confirm.onPress(); await flush();
  assert.equal(screen.button('Confirm cancel workout').disabled, true);
  assert.equal(writes(f).length, 1);
  const call = writes(f)[0]; gate.resolve(await store.handler(call.url, call));
  await Promise.all([first, second]); await flush();
  assert.match(screen.text(), /No workouts yet/);
  screen.blur();
});

for (const removed of [true, false]) {
  test(`A lost DELETE response checks the workout without repeating deletion (removed: ${removed})`, async () => {
    const { f, screen, store, workoutId } = await workoutFixture();
    f.handleWorkoutRequest = async (url, options) => {
      if (options.method !== 'DELETE') return store.handler(url, options);
      if (removed) store.rows.delete(workoutId);
      throw new Error('Response lost');
    };
    screen.button('Cancel workout').onPress();
    await screen.button('Confirm cancel workout').onPress(); await flush();
    assert.equal(writes(f).length, 1);
    assert.equal(store.rows.has(workoutId), !removed);
    if (removed) assert.deepEqual(screen.params(), {});
    else {
      assert.deepEqual(screen.routes, []);
      assert.equal(hasButton(screen, 'Confirm cancel workout'), true);
      assert.match(screen.text(), /Unable to reach the workout service/);
      assert.equal(screen.button('Keep workout').disabled, false);
    }
    screen.blur();
  });
}

test('Uncertain deletion blocks further writes until Reload confirms the workout is gone', async () => {
  const { f, screen, store, workoutId } = await workoutFixture();
  f.handleWorkoutRequest = async (url, options) => {
    if (options.method === 'DELETE') store.rows.delete(workoutId);
    throw new Error('Offline');
  };
  screen.button('Cancel workout').onPress();
  await screen.button('Confirm cancel workout').onPress(); await flush();
  assert.match(screen.text(), /result could not be confirmed/);
  assert.equal(screen.button('Confirm cancel workout').disabled, true);
  f.handleWorkoutRequest = store.handler;
  screen.button('Reload workout').onPress(); await flush();
  assert.deepEqual(screen.params(), {});
  assert.equal(writes(f).length, 1);
  screen.blur();
});

for (const status of [400, 401, 429, 500]) {
  test(`A rejected workout deletion (${status}) keeps the workout`, async () => {
    const { f, screen, store, workoutId } = await workoutFixture();
    f.handleWorkoutRequest = (url, options) => options.method === 'DELETE'
      ? response(status, { error: 'Unable to delete workout.' }) : store.handler(url, options);
    screen.button('Cancel workout').onPress();
    await screen.button('Confirm cancel workout').onPress(); await flush();
    assert.equal(store.rows.has(workoutId), true);
    assert.equal(writes(f).length, 1);
    assert.deepEqual(screen.routes, []);
    assert.equal(screen.button('Keep workout').disabled, false);
    screen.blur();
  });
}

test('Deletion in another tab is reconciled as absence', async () => {
  const { screen, store, workoutId } = await workoutFixture();
  screen.button('Cancel workout').onPress();
  store.rows.delete(workoutId);
  await screen.button('Confirm cancel workout').onPress(); await flush();
  assert.deepEqual(screen.params(), {});
  assert.match(screen.text(), /No workouts yet/);
  screen.blur();
});

test('A deletion completed while away is reconciled on refocus', async () => {
  const { f, screen, store } = await workoutFixture();
  const gate = deferred();
  f.handleWorkoutRequest = (url, options) => options.method === 'DELETE' ? gate.promise : store.handler(url, options);
  screen.button('Cancel workout').onPress();
  const removing = screen.button('Confirm cancel workout').onPress(); await flush();
  screen.blur(); await flush();
  const call = writes(f)[0]; gate.resolve(await store.handler(call.url, call));
  await removing; await flush();
  assert.deepEqual(screen.routes, []);
  screen.focus(); await flush();
  assert.deepEqual(screen.params(), {});
  assert.equal(writes(f).length, 1);
  screen.blur();
});

test('A late deletion cannot navigate over another account', async () => {
  const { f, screen, store } = await workoutFixture();
  const gate = deferred();
  f.handleWorkoutRequest = (url, options) => options.method === 'DELETE' ? gate.promise : store.handler(url, options);
  screen.button('Cancel workout').onPress();
  const removing = screen.button('Confirm cancel workout').onPress(); await flush();
  f.user = { id: 'replacement-user', email: 'replacement@example.com' };
  await f.api.saveSession({ ...f.saved(), access_token: 'replacement-token', user: f.user });
  screen.appState('active'); await flush();
  gate.resolve({ status: 204 }); await removing; await flush();
  assert.deepEqual(screen.routes, []);
  assert.equal(hasButton(screen, 'Confirm cancel workout'), false);
  assert.equal(JSON.parse(f.raw).access_token, 'replacement-token');
  screen.blur();
});

for (const [width, fontScale, layout] of [[1440, 1, 'wide'], [390, 1, 'stacked'], [320, 1, 'stacked'], [1100, 1.8, 'stacked']]) {
  test(`Workouts uses ${layout} layout at ${width}px and font scale ${fontScale}`, async () => {
    const f = fixture(); f.raw = JSON.stringify(f.saved()); f.viewport = {width, height: 900, fontScale};
    const store = server(f, [row(f)]); const screen = await f.restore('workouts');
    assert.ok(screen.nodes().some(n => n.props?.testID === `workouts-${layout}`));
    assert.deepEqual(clone(screen.tabs().map(tab => tab.title)), ['Home', 'Workouts', 'Food Log', 'Budget', 'Profile']);
    screen.button('Workout Progress').onPress(); assert.equal(screen.routes.at(-1), '/workout-progress');
    screen.tab('Home').onPress(); assert.equal(screen.routes.at(-1), '/dashboard');
    assert.equal(writes(f).length, 0); screen.blur();
  });
}

test('Ongoing sessions appear first without inventing stats or changing either group order', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved());
  server(f, [row(f, 1, { started_at: '2026-11-19T10:00:00Z' }),
    row(f, 2, { completed_at: '2026-11-21T11:00:00Z', started_at: '2026-11-21T10:00:00Z' }),
    row(f, 3, { started_at: '2026-11-20T10:00:00Z' })]);
  const screen = await f.restore('workouts');
  const rows = screen.nodes().filter(n => n.props?.testID?.startsWith('workout-row-'));
  assert.deepEqual(rows.map(n=>n.props.testID), [3,1,2].map(n=>'workout-row-'+uuid(n)));
  assert.doesNotMatch(screen.text(), /streak|calories burned|weekly goal/i);
  assert.ok(!screen.buttons().some(b => b.title === 'Back to Dashboard'));
  const resume = screen.buttons().find(b=>b.accessibilityLabel==='Resume workout');
  resume.onPress(); await flush(); assert.equal(screen.params().workoutId, uuid(3));
  assert.equal(writes(f).length, 0); screen.blur();
});
