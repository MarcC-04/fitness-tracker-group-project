const { test, assert, fixture, response, deferred, flush } = require('./helpers/frontend.cjs');

const success = f => response(200, { user: f.user,
  session: { ...f.saved(), expires_at: Math.floor(f.now / 1000) + 60 } });

for (const platform of ['web', 'ios', 'android']) {
  test(`${platform}: Email return focuses Password and Password return submits Login once`, async () => {
    const f = fixture(platform), screen = f.screen('login');
    screen.fill(' test@example.com ');
    let focused = 0;
    screen.field('Password').inputRef.current = { focus() { focused++; } };
    assert.equal(screen.field('Email').returnKeyType, 'next');
    screen.field('Email').onSubmitEditing();
    assert.equal(focused, 1);
    assert.equal(f.requests.length, 0);

    const pending = deferred();
    f.handleRequest = () => pending.promise;
    const enter = screen.field('Password').onSubmitEditing;
    const click = screen.button('Log in').onPress;
    assert.equal(screen.field('Password').returnKeyType, 'go');
    const attempts = [enter(), enter(), click()];
    await flush();
    assert.equal(f.requests.length, 1, 'Enter and click share the same synchronous submission guard');
    assert.equal(screen.button('Logging in...').disabled, true);
    assert.equal(f.requests[0].url, 'https://backend.invalid/api/auth/login');
    assert.deepEqual(JSON.parse(f.requests[0].body), { email: 'test@example.com', password: 'password123' });
    pending.resolve(success(f));
    await Promise.all(attempts);
    assert.deepEqual(screen.routes, ['/dashboard']);
    assert.equal(screen.field('Password').value, '');
    assert.equal(JSON.parse(f.raw).user.id, f.user.id);
    screen.blur();
    assert.equal(f.timers.size, 0);
  });
}

test('Keyboard submission preserves validation and genuine authentication failures', async () => {
  const f = fixture(), screen = f.screen('login');
  await screen.field('Password').onSubmitEditing();
  assert.equal(f.requests.length, 0);
  assert.equal(screen.field('Email').error, 'Enter a valid email address.');
  assert.equal(screen.field('Password').error, 'Enter your password.');
  screen.fill('invalid-email');
  await screen.field('Password').onSubmitEditing();
  assert.equal(f.requests.length, 0);
  screen.field('Email').onChangeText('test@example.com');
  f.handleRequest = async () => response(401);
  await screen.field('Password').onSubmitEditing();
  assert.match(screen.text(), /Incorrect email or password/);
  assert.equal(screen.field('Password').value, 'password123');
  assert.equal(f.raw, null);
  assert.equal(screen.button('Log in').disabled, false);
  assert.deepEqual(screen.routes, []);
  assert.equal(f.requests.length, 1);
  screen.blur();
});

test('The first login after idle can succeed before the deadline without a warm-up or second POST', async () => {
  const f = fixture(), screen = f.screen('login');
  await f.advance(20_000);
  screen.fill();
  const pending = deferred();
  f.handleRequest = () => pending.promise;
  const attempt = screen.button('Log in').onPress();
  await f.advance(9_900);
  assert.equal(screen.button('Logging in...').disabled, true);
  pending.resolve(success(f));
  await attempt;
  assert.equal(f.requests.length, 1);
  assert.deepEqual(screen.routes, ['/dashboard']);
  assert.equal(screen.field('Password').value, '');
  screen.blur();
  assert.equal(f.timers.size, 0);
});

test('A stalled first login is a timeout, releases the guard, and ignores late success without retrying', async () => {
  const f = fixture(), screen = f.screen('login'), pending = deferred();
  screen.fill();
  f.handleRequest = () => pending.promise;
  const attempt = screen.field('Password').onSubmitEditing();
  await f.advance(10_000);
  await attempt;
  assert.match(screen.text(), /Request timed out/);
  assert.doesNotMatch(screen.text(), /Can't reach/);
  assert.equal(f.requests.length, 1);
  assert.equal(f.requests[0].signal.aborted, true);
  assert.equal(screen.button('Log in').disabled, false);
  assert.equal(screen.field('Password').value, 'password123');
  pending.resolve(success(f));
  await flush();
  assert.equal(f.raw, null);
  assert.deepEqual(screen.routes, []);
  f.handleRequest = async () => success(f);
  await screen.field('Password').onSubmitEditing();
  assert.equal(f.requests.length, 2);
  assert.deepEqual(screen.routes, ['/dashboard']);
  screen.blur();
});

test('An interrupted response body is distinct from a connection failure and never retries Login automatically', async () => {
  const f = fixture(), screen = f.screen('login');
  screen.fill();
  f.handleRequest = async () => ({ status: 200, json: async () => { throw new TypeError('Body interrupted'); } });
  await screen.field('Password').onSubmitEditing();
  assert.match(screen.text(), /invalid login response/);
  assert.doesNotMatch(screen.text(), /Can't reach|Body interrupted/);
  assert.equal(f.raw, null);
  assert.deepEqual(screen.routes, []);
  assert.equal(screen.field('Password').value, 'password123');
  await flush();
  assert.equal(f.requests.length, 1);
  f.handleRequest = async () => success(f);
  await screen.field('Password').onSubmitEditing();
  assert.equal(f.requests.length, 2);
  assert.deepEqual(screen.routes, ['/dashboard']);
  screen.blur();
});

test('Submission remains locked until native session persistence finishes', async () => {
  const f = fixture('ios'), screen = f.screen('login'), write = deferred();
  screen.fill();
  f.handleRequest = async () => success(f);
  f.nativeWrite = () => write.promise;
  const attempt = screen.field('Password').onSubmitEditing();
  await flush();
  await screen.field('Password').onSubmitEditing();
  assert.equal(f.requests.length, 1);
  assert.equal(screen.button('Logging in...').disabled, true);
  write.resolve();
  await attempt;
  assert.deepEqual(screen.routes, ['/dashboard']);
  assert.equal(screen.field('Password').value, '');
  screen.blur();
});
