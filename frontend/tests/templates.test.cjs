const { test, assert, fixture, response, deferred, flush } = require('./helpers/frontend.cjs');
const uuid = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const clone = data => JSON.parse(JSON.stringify(data));
const targets = [{ set_number: 1, reps: 10, weight: 40 }, { set_number: 2, reps: 8, weight: 45 }];
const writes = f => f.templateRequests.filter(call => call.method !== 'GET');

async function setup({ detail = false, completed = false, count = 1, platform = 'web', emptyWorkout = false } = {}) {
  const f = fixture(platform); f.raw = JSON.stringify(f.saved());
  const source = { id: uuid(1), user_id: f.user.id, started_at: '2026-11-23T10:00:00Z',
    completed_at: completed ? '2026-11-23T11:00:00Z' : null,
    workout_exercises: emptyWorkout ? [] : [{ id: uuid(10), exercise_name: 'BENCHPRESS', exercise_order: 1,
      target_sets: [], workout_sets: [{ id: uuid(20), ...targets[0] }] }] };
  const workouts = new Map([[source.id, clone(source)]]);
  const templates = new Map(Array.from({ length: count }, (_, i) => {
    const row = { id: uuid(100 + i), user_id: f.user.id, name: i ? `Routine ${i + 1}` : 'Push Day',
      created_at: '2026-11-23T12:00:00Z', exercises: [{ exercise_name: 'BENCHPRESS', exercise_order: 1, target_sets: clone(targets) }] };
    return [row.id, row];
  }));
  let nextId = 1000;
  const reply = (status, data) => response(status, clone(data));
  const workoutHandler = async (url, options) => {
    const parts = new URL(url).pathname.split('/').filter(Boolean);
    if (parts.length === 2) return reply(200, { workouts: [...workouts.values()].filter(row => row.user_id === f.user.id)
      .sort((a, b) => b.started_at.localeCompare(a.started_at) || b.id.localeCompare(a.id))
      .map(({ id, started_at, completed_at, template_name }) => ({ id, started_at, completed_at, template_name })) });
    const workout = workouts.get(parts[2]);
    if (!workout || workout.user_id !== f.user.id) return reply(404, { error: 'Workout not found.' });
    if (options.method === 'GET') return reply(200, workout);
    const exercise = workout.workout_exercises.find(row => row.id === parts[4]);
    if (!exercise) return reply(404, { error: 'Exercise not found.' });
    const body = JSON.parse(options.body);
    const set = { id: uuid(nextId++), set_number: body.setNumber, reps: body.reps, weight: body.weight };
    exercise.workout_sets.push(set);
    return reply(201, { ...set, workout_exercise_id: exercise.id });
  };
  const templateHandler = async (url, options) => {
    const parsed = new URL(url), parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length === 2) {
      if (options.method === 'GET') {
        const offset = Number(parsed.searchParams.get('offset') || 0);
        return reply(200, { templates: [...templates.values()].filter(row => row.user_id === f.user.id).slice(offset, offset + 50)
          .map(({ id, name, created_at }) => ({ id, name, created_at })), offset, limit: 50 });
      }
      const body = JSON.parse(options.body), workout = workouts.get(body.workoutId);
      if (!workout || workout.user_id !== f.user.id) return reply(404, { error: 'Workout not found.' });
      const row = { id: uuid(nextId++), user_id: f.user.id, name: body.name, created_at: '2026-11-23T13:00:00Z',
        exercises: workout.workout_exercises.map(exercise => ({ exercise_name: exercise.exercise_name,
          exercise_order: exercise.exercise_order, target_sets: exercise.workout_sets.map(({ set_number, reps, weight }) => ({ set_number, reps, weight })) })) };
      templates.set(row.id, row);
      return reply(201, row);
    }
    const template = templates.get(parts[2]);
    if (!template || template.user_id !== f.user.id) return reply(404, { error: 'Template not found.' });
    if (options.method === 'GET') return reply(200, template);
    if (options.method === 'DELETE') {
      templates.delete(template.id);
      return { status: 204, json() { throw new Error('204 has no JSON body'); } };
    }
    const workout = { id: uuid(nextId++), user_id: f.user.id, template_name: template.name, started_at: '2026-11-24T10:00:00Z', completed_at: null,
      workout_exercises: template.exercises.map(exercise => ({ ...clone(exercise), id: uuid(nextId++), workout_sets: [] })) };
    workouts.set(workout.id, workout);
    const { workout_exercises, ...summary } = workout;
    return reply(201, summary);
  };
  f.handleWorkoutRequest = workoutHandler;
  f.handleTemplateRequest = templateHandler;
  const screen = await f.restore('workouts', undefined, detail ? { workoutId: source.id } : {});
  return { f, screen, source, workouts, templates, templateHandler, workoutHandler };
}

test('A template session keeps its name and start timestamp in history after the template is removed', async () => {
  const { screen, workouts, templates } = await setup();
  await screen.button('Saved templates').onPress(); await flush();
  await screen.button('Start workout (Push Day)').onPress(); await flush();
  const id = screen.params().workoutId;
  assert.equal(workouts.get(id).template_name, 'Push Day');
  assert.match(screen.text(), /Push Day/);
  templates.clear();
  screen.tab('Workouts').onPress(); await flush(); await flush();
  assert.equal(screen.params().workoutId, undefined);
  const expected = 'Push Day · ' + new Date(workouts.get(id).started_at).toLocaleString();
  assert.ok(screen.text().includes(expected));
  screen.button('Resume workout').onPress(); await flush();
  assert.equal(screen.params().workoutId, id);
  assert.match(screen.text(), /Push Day/);
  screen.blur();
});

test('Templates open within Workouts, load privately on demand and show targets', async () => {
  const { f, screen, templates } = await setup();
  templates.set(uuid(999), { ...clone(templates.get(uuid(100))), id: uuid(999), user_id: 'another-user', name: 'Private routine' });
  assert.equal(f.templateRequests.length, 0);
  await screen.button('Saved templates').onPress(); await flush();
  assert.deepEqual(screen.routes, []);
  assert.match(screen.text(), /Push Day/);
  assert.doesNotMatch(screen.text(), /Private routine/);
  assert.equal(f.templateRequests[0].headers.Authorization, 'Bearer synthetic-token');
  await screen.button('View template (Push Day)').onPress(); await flush();
  assert.match(screen.text(), /Target set 1: 10 reps at 40 kg/);
  assert.match(screen.text(), /Target set 2: 8 reps at 45 kg/);
  screen.button('Close templates').onPress();
  assert.equal(screen.buttons().some(b => (b.accessibilityLabel ?? b.title) === 'View template (Push Day)'), false);
  screen.blur();
});

for (const completed of [false, true]) {
  test(`Save as template works for ${completed ? 'completed' : 'ongoing'} workouts`, async () => {
    const { f, screen, source, templates } = await setup({ detail: true, completed, count: 0 });
    screen.field('Template name').onChangeText(' My Routine ');
    await screen.button('Save template').onPress(); await flush();
    assert.deepEqual(JSON.parse(writes(f)[0].body), { name: 'My Routine', workoutId: source.id });
    assert.equal(screen.field('Template name').value, '');
    assert.match(screen.text(), /Template saved/);
    assert.equal(templates.size, 1);
    await screen.button('Saved templates').onPress(); await flush();
    screen.button('View template (My Routine)');
    screen.blur();
  });
}

for (const name of ['', '   ', 'x'.repeat(101)]) {
  test(`Invalid template name is rejected locally (${name.length} characters)`, async () => {
    const { f, screen } = await setup({ detail: true });
    screen.field('Template name').onChangeText(name);
    await screen.button('Save template').onPress(); await flush();
    assert.equal(writes(f).length, 0);
    assert.equal(screen.field('Template name').error, 'Enter a template name of 1-100 characters.');
    screen.blur();
  });
}

test('An empty workout cannot be saved as a template', async () => {
  const { f, screen } = await setup({ detail: true, emptyWorkout: true });
  assert.equal(screen.button('Save template').disabled, true);
  screen.field('Template name').onChangeText('Empty');
  await screen.button('Save template').onPress();
  assert.equal(writes(f).length, 0);
  screen.blur();
});

for (const platform of ['web', 'ios']) {
  test(`${platform}: reuse prefills targets, logs only on Save, and advances to the next target`, async () => {
    const { f, screen, source, workouts } = await setup({ platform });
    await screen.button('Saved templates').onPress();
    await screen.button('Start workout (Push Day)').onPress(); await flush();
    const workoutId = screen.params().workoutId;
    assert.notEqual(workoutId, source.id);
    const copied = workouts.get(workoutId), exercise = copied.workout_exercises[0];
    assert.equal(copied.completed_at, null);
    assert.deepEqual(exercise.workout_sets, []);
    assert.match(screen.text(), /Targets are suggestions/);
    assert.equal(screen.field('Reps (1. BENCHPRESS)').value, '10');
    assert.equal(screen.field('Weight in kg (1. BENCHPRESS)').value, '40');
    assert.equal(f.workoutRequests.filter(call => call.method === 'POST').length, 0);
    await screen.button('Save set (1. BENCHPRESS)').onPress(); await flush();
    assert.equal(exercise.workout_sets.length, 1);
    assert.equal(screen.field('Reps (1. BENCHPRESS)').value, '8');
    assert.equal(screen.field('Weight in kg (1. BENCHPRESS)').value, '45');
    screen.field('Weight in kg (1. BENCHPRESS)').onChangeText('50');
    await screen.button('Save set (1. BENCHPRESS)').onPress(); await flush();
    assert.deepEqual(exercise.workout_sets.map(({ reps, weight }) => ({ reps, weight })), [{ reps: 10, weight: 40 }, { reps: 8, weight: 50 }]);
    assert.deepEqual(exercise.target_sets, targets);
    assert.equal(screen.field('Reps (1. BENCHPRESS)').value, '');
    assert.equal(screen.field('Weight in kg (1. BENCHPRESS)').value, '50');
    screen.blur();
  });
}

test('Template deletion requires confirmation, supports Keep, and preserves workouts', async () => {
  const { f, screen, templates, workouts } = await setup();
  await screen.button('Saved templates').onPress();
  screen.button('Delete template (Push Day)').onPress();
  assert.match(screen.text(), /Past workouts .* will be kept/);
  assert.equal(writes(f).length, 0);
  screen.button('Keep template').onPress();
  assert.equal(writes(f).length, 0);
  screen.button('Delete template (Push Day)').onPress();
  await screen.button('Confirm delete template').onPress(); await flush();
  assert.equal(templates.size, 0);
  assert.equal(workouts.size, 1);
  assert.equal(writes(f).filter(call => call.method === 'DELETE').length, 1);
  assert.match(screen.text(), /No saved templates yet/);
  assert.match(screen.text(), /Template deleted/);
  screen.blur();
});

test('Template pagination reaches later pages and resets after deletion', async () => {
  const { f, screen } = await setup({ count: 51 });
  await screen.button('Saved templates').onPress();
  assert.equal(screen.buttons().filter(b => b.title.startsWith('View template')).length, 50);
  await screen.button('Load more templates').onPress(); await flush();
  assert.equal(screen.buttons().filter(b => b.title.startsWith('View template')).length, 51);
  assert.ok(f.templateRequests[1].url.endsWith('?offset=50'));
  assert.equal(screen.buttons().some(b => b.title === 'Load more templates'), false);
  screen.button('Delete template (Push Day)').onPress();
  await screen.button('Confirm delete template').onPress();
  assert.ok(f.templateRequests.at(-1).url.endsWith('?offset=0'));
  assert.equal(screen.buttons().filter(b => b.title.startsWith('View template')).length, 50);
  screen.blur();
});

for (const failure of [500, 'network', 'malformed']) {
  test(`Template list failure ${failure} can be refreshed without writes`, async () => {
    const { f, screen, templateHandler } = await setup();
    f.handleTemplateRequest = async () => {
      if (failure === 'network') throw new Error('Offline');
      return response(failure === 'malformed' ? 200 : 500, failure === 'malformed' ? {} : { error: 'Templates unavailable.' });
    };
    await screen.button('Saved templates').onPress(); await flush();
    assert.match(screen.text(), /unavailable|Unable|Invalid/);
    f.handleTemplateRequest = templateHandler;
    await screen.button('Refresh templates').onPress(); await flush();
    screen.button('View template (Push Day)');
    assert.equal(writes(f).length, 0);
    screen.blur();
  });
}

for (const kind of ['save', 'start', 'delete']) {
  test(`Repeated ${kind} clicks send only one template write`, async () => {
    const { f, screen, templateHandler } = await setup({ detail: kind === 'save' });
    let title;
    if (kind === 'save') { screen.field('Template name').onChangeText('New routine'); title = 'Save template'; }
    else {
      await screen.button('Saved templates').onPress();
      if (kind === 'delete') screen.button('Delete template (Push Day)').onPress();
      title = kind === 'start' ? 'Start workout (Push Day)' : 'Confirm delete template';
    }
    const pending = deferred();
    f.handleTemplateRequest = (url, options) => options.method !== 'GET' ? pending.promise : templateHandler(url, options);
    const press = screen.button(title).onPress;
    const saving = press(); await flush();
    assert.equal(screen.button(title).disabled, true);
    await press();
    assert.equal(writes(f).length, 1);
    const call = writes(f)[0]; pending.resolve(await templateHandler(call.url, call));
    await saving; await flush();
    assert.equal(writes(f).length, 1);
    screen.blur();
  });

  test(`A lost ${kind} response never automatically repeats the template write`, async () => {
    const { f, screen, templateHandler, workouts } = await setup({ detail: kind === 'save' });
    let title;
    if (kind === 'save') { screen.field('Template name').onChangeText('New routine'); title = 'Save template'; }
    else {
      await screen.button('Saved templates').onPress();
      if (kind === 'delete') screen.button('Delete template (Push Day)').onPress();
      title = kind === 'start' ? 'Start workout (Push Day)' : 'Confirm delete template';
    }
    f.handleTemplateRequest = async (url, options) => {
      const result = await templateHandler(url, options);
      if (options.method !== 'GET') throw new Error('Response lost after commit');
      return result;
    };
    await screen.button(title).onPress(); await flush();
    assert.equal(writes(f).length, 1);
    assert.match(screen.text(), kind === 'save' ? /may have been saved/ : kind === 'start' ? /may have been started/ : /Template deleted/);
    if (kind === 'start') { assert.equal(workouts.size, 2); assert.equal(screen.params().workoutId, undefined); }
    if (kind === 'save') assert.equal(screen.field('Template name').value, 'New routine');
    screen.blur();
  });
}

test('A failed template refresh after saving blocks writes until explicit refresh succeeds', async () => {
  const { f, screen, templateHandler } = await setup({ detail: true });
  screen.field('Template name').onChangeText('New routine');
  f.handleTemplateRequest = (url, options) => options.method === 'GET' ? response(500, {}) : templateHandler(url, options);
  await screen.button('Save template').onPress(); await flush();
  assert.equal(screen.field('Template name').value, '');
  assert.equal(screen.button('Save template').disabled, true);
  f.handleTemplateRequest = templateHandler;
  await screen.button('Saved templates').onPress(); await flush();
  assert.equal(screen.button('Save template').disabled, false);
  assert.equal(writes(f).length, 1);
  screen.blur();
});

test('A template removed in another tab cannot start a workout and refreshes the list', async () => {
  const { f, screen, templates, workouts } = await setup();
  await screen.button('Saved templates').onPress();
  templates.clear();
  await screen.button('Start workout (Push Day)').onPress(); await flush();
  assert.match(screen.text(), /Template not found/);
  assert.equal(workouts.size, 1);
  assert.deepEqual(screen.routes, []);
  assert.equal(writes(f).length, 1);
  screen.blur();
});

test('Template 401 triggers shared verification once without retrying the template request', async () => {
  const { f, screen } = await setup();
  f.handleTemplateRequest = async () => response(401);
  await screen.button('Saved templates').onPress(); await flush();
  assert.equal(f.templateRequests.length, 1);
  assert.equal(f.requests.length, 2);
  assert.equal(writes(f).length, 0);
  screen.blur();
});

test('A late private template list cannot appear in a replacement account', async () => {
  const { f, screen } = await setup();
  const pending = deferred(); f.handleTemplateRequest = () => pending.promise;
  const opening = screen.button('Saved templates').onPress(); await flush();
  f.user = { id: 'new-user', email: 'new@example.com' };
  await f.api.saveSession({ ...f.saved(), access_token: 'new-token', user: f.user });
  screen.appState('active'); await flush();
  pending.resolve(response(200, { templates: [{ id: uuid(100), name: 'Private routine A', created_at: '2026-11-23T12:00:00Z' }], offset: 0, limit: 50 }));
  await opening; await flush();
  assert.doesNotMatch(screen.text(), /Private routine A/);
  assert.equal(JSON.parse(f.raw).access_token, 'new-token');
  screen.blur();
});

test('A late template start cannot navigate over a replacement login', async () => {
  const { f, screen } = await setup();
  await screen.button('Saved templates').onPress();
  const pending = deferred(); f.handleTemplateRequest = () => pending.promise;
  const starting = screen.button('Start workout (Push Day)').onPress(); await flush();
  const oldUser = f.user;
  f.user = { id: 'new-user', email: 'new@example.com' };
  await f.api.saveSession({ ...f.saved(), access_token: 'new-token', user: f.user });
  screen.appState('active'); await flush();
  pending.resolve(response(201, { id: uuid(999), user_id: oldUser.id, started_at: '2026-11-23T12:00:00Z', completed_at: null }));
  await starting; await flush();
  assert.deepEqual(screen.routes, []);
  assert.deepEqual(screen.params(), {});
  assert.doesNotMatch(screen.text(), /Push Day/);
  screen.blur();
});

test('Foreground verification releases a cancelled template read and allows refresh', async () => {
  const { f, screen, templateHandler } = await setup();
  const pending = deferred(); f.handleTemplateRequest = () => pending.promise;
  const opening = screen.button('Saved templates').onPress(); await flush();
  assert.equal(screen.button('Refresh templates').disabled, true);
  screen.appState('active'); await flush();
  assert.equal(screen.button('Refresh templates').disabled, false);
  f.handleTemplateRequest = templateHandler;
  await screen.button('Refresh templates').onPress();
  pending.resolve(response(200, { templates: [], offset: 0, limit: 50 }));
  await opening; await flush();
  screen.button('View template (Push Day)');
  screen.blur();
});

test('An interrupted template save requires checking the list before another write', async () => {
  const { f, screen, templateHandler } = await setup({ detail: true });
  screen.field('Template name').onChangeText('Interrupted routine');
  const pending = deferred(); f.handleTemplateRequest = () => pending.promise;
  const saving = screen.button('Save template').onPress(); await flush();
  screen.appState('active'); await flush();
  assert.match(screen.text(), /template request was interrupted/);
  assert.equal(screen.button('Save template').disabled, true);
  f.handleTemplateRequest = templateHandler;
  await screen.button('Saved templates').onPress(); await flush();
  assert.equal(screen.button('Save template').disabled, false);
  const call = writes(f)[0]; pending.resolve(await templateHandler(call.url, call));
  await saving; await flush();
  assert.equal(writes(f).length, 1);
  assert.equal(screen.field('Template name').value, 'Interrupted routine');
  screen.blur();
});

for (const status of [400, 404, 429]) {
  test(`Rejected template save ${status} retains the name without claiming success`, async () => {
    const { f, screen } = await setup({ detail: true });
    screen.field('Template name').onChangeText('My routine');
    f.handleTemplateRequest = async () => response(status, { error: 'Template save rejected.' });
    await screen.button('Save template').onPress(); await flush();
    assert.equal(screen.field('Template name').value, 'My routine');
    assert.match(screen.text(), /Template save rejected/);
    assert.doesNotMatch(screen.text(), /Template saved\./);
    assert.equal(f.templateRequests.length, 1);
    screen.blur();
  });
}

for (const badTarget of [
  { set_number: 1, reps: 0, weight: 40 },
  { set_number: 1, reps: 2147483648, weight: 40 },
  { set_number: 1, reps: 10, weight: -1 },
  { set_number: 1, reps: 10, weight: '40' },
]) {
  test(`Malformed template targets are rejected: ${JSON.stringify(badTarget)}`, async () => {
    const { f, screen, templateHandler } = await setup();
    await screen.button('Saved templates').onPress();
    await screen.button('View template (Push Day)').onPress();
    assert.match(screen.text(), /Target set 1: 10 reps at 40 kg/);
    f.handleTemplateRequest = async (url, options) => {
      const result = await templateHandler(url, options), data = await result.json();
      data.exercises[0].target_sets = [badTarget];
      return response(200, data);
    };
    await screen.button('View template (Push Day)').onPress(); await flush();
    assert.match(screen.text(), /Invalid/);
    assert.doesNotMatch(screen.text(), /Target set 1:/);
    screen.blur();
  });
}

test('A timed-out template read releases controls and permits an explicit refresh', async () => {
  const { f, screen, templateHandler } = await setup();
  f.handleTemplateRequest = (url, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('Aborted')));
  });
  const opening = screen.button('Saved templates').onPress(); await flush();
  await f.advance(10_000); await opening;
  assert.match(screen.text(), /Unable to reach/);
  assert.equal(screen.button('Refresh templates').disabled, false);
  f.handleTemplateRequest = templateHandler;
  await screen.button('Refresh templates').onPress();
  screen.button('View template (Push Day)');
  screen.blur();
  assert.equal(f.timers.size, 0);
});

for (const kind of ['save', 'delete']) {
  test(`A late template ${kind} result cannot restore another account's data`, async () => {
    const { f, screen } = await setup({ detail: kind === 'save' });
    if (kind === 'save') screen.field('Template name').onChangeText('Private name A');
    else {
      await screen.button('Saved templates').onPress();
      screen.button('Delete template (Push Day)').onPress();
    }
    const pending = deferred(); f.handleTemplateRequest = () => pending.promise;
    const changing = screen.button(kind === 'save' ? 'Save template' : 'Confirm delete template').onPress(); await flush();
    f.user = { id: 'new-user', email: 'new@example.com' };
    await f.api.saveSession({ ...f.saved(), access_token: 'new-token', user: f.user });
    screen.appState('active'); await flush();
    pending.resolve(kind === 'save' ? response(201, { id: uuid(999), name: 'Private name A', created_at: '2026-11-23T12:00:00Z',
      exercises: [{ exercise_name: 'BENCHPRESS', exercise_order: 1, target_sets: targets }] }) : response(204));
    await changing; await flush();
    assert.doesNotMatch(screen.text(), /Private name A|Push Day|Template saved|Template deleted/);
    assert.equal(JSON.parse(f.raw).access_token, 'new-token');
    assert.deepEqual(screen.routes, []);
    screen.blur();
  });
}
