const { test, assert, fixture, response, deferred, flush } = require('./helpers/frontend.cjs');

const actions = {
  login: { ready: 'Log in', loading: 'Logging in...', status: 200 },
  signup: { ready: 'Sign up', loading: 'Creating account...', status: 202 },
  logout: { ready: 'Log out', loading: 'Logging out...', status: 204 },
};
function success(f, action, token = 'new-token') {
  return response(actions[action].status, { user: f.user, session: { ...f.saved(), access_token: token } });
}

for (const platform of ['web', 'ios']) {
  for (const action of Object.keys(actions)) {
    test(`${platform}: ${action} times out a stalled request and ignores late success during retry`, async () => {
      const f = fixture(platform);
      if (action === 'logout') f.raw = JSON.stringify(f.saved());
      const screen = action === 'logout' ? await f.restore('dashboard') : f.screen(action);
      if (action !== 'logout') screen.fill();
      const stored = f.raw;
      const old = deferred();
      // Deliberately ignore abort: the deadline must still settle the handler.
      f.handleRequest = () => old.promise;
      const attempt = screen.button(actions[action].ready).onPress();
      await flush();
      const request = f.requests.at(-1);
      assert.equal(screen.button(actions[action].loading).disabled, true);
      await f.advance(9_999);
      assert.equal(screen.button(actions[action].loading).disabled, true);
      await f.advance(1);
      assert.equal(screen.button(actions[action].ready).disabled, false);
      await attempt;
      assert.match(screen.text(), /timed out/);
      assert.equal(request.signal.aborted, true);
      assert.equal(f.raw, stored);
      assert.deepEqual(screen.routes, []);

      const retry = deferred();
      f.handleRequest = () => retry.promise;
      const retrying = screen.button(actions[action].ready).onPress();
      await flush();
      old.resolve(success(f, action, 'stale-token'));
      await flush();
      assert.equal(screen.button(actions[action].loading).disabled, true);
      assert.equal(f.raw, stored);
      assert.deepEqual(screen.routes, []);
      retry.resolve(success(f, action));
      await retrying;
      await flush();
      assert.doesNotMatch(screen.text(), /timed out/);
      if (action === 'login') {
        assert.equal(JSON.parse(f.raw).access_token, 'new-token');
        assert.deepEqual(screen.routes, ['/dashboard']);
      } else if (action === 'signup') {
        assert.match(screen.text(), /Registration request received/);
        assert.equal(screen.button('Sign up').disabled, false);
      } else {
        assert.equal(f.raw, null);
        assert.deepEqual(screen.routes, ['/']);
      }
      screen.blur();
      assert.equal(f.timers.size, 0);
    });
  }

  test(`${platform}: login times out a stalled response body without saving its late session`, async () => {
    const f = fixture(platform), body = deferred();
    f.handleRequest = async () => ({ status: 200, json: () => body.promise });
    const screen = f.screen('login');
    screen.fill();
    const attempt = screen.button('Log in').onPress();
    await flush();
    await f.advance(10_000);
    assert.equal(screen.button('Log in').disabled, false);
    await attempt;
    assert.match(screen.text(), /timed out/);
    assert.equal(f.requests[0].signal.aborted, true);
    assert.equal(f.raw, null);
    assert.deepEqual(screen.routes, []);
    body.resolve({ user: f.user, session: f.saved() });
    await flush();
    assert.equal(f.raw, null);
    assert.deepEqual(screen.routes, []);
    assert.equal(f.timers.size, 0);
  });
}

for (const action of Object.keys(actions)) {
  test(`${action} returns to a usable state after network rejection and can retry`, async () => {
    const f = fixture();
    if (action === 'logout') f.raw = JSON.stringify(f.saved());
    const screen = action === 'logout' ? await f.restore('dashboard') : f.screen(action);
    if (action !== 'logout') screen.fill();
    const stored = f.raw;
    f.handleRequest = async () => { throw new Error('Offline'); };
    await screen.button(actions[action].ready).onPress();
    assert.equal(screen.button(actions[action].ready).disabled, false);
    assert.match(screen.text(), /Can't reach/);
    assert.equal(f.raw, stored);
    assert.deepEqual(screen.routes, []);
    f.handleRequest = async () => success(f, action);
    await screen.button(actions[action].ready).onPress();
    assert.doesNotMatch(screen.text(), /Can't reach/);
    screen.blur();
    assert.equal(f.timers.size, 0);
  });

  test(`${action} clears its deadline after a prompt response`, async () => {
    const f = fixture();
    if (action === 'logout') f.raw = JSON.stringify(f.saved());
    const screen = action === 'logout' ? await f.restore('dashboard') : f.screen(action);
    if (action !== 'logout') screen.fill();
    f.handleRequest = async () => success(f, action);
    await screen.button(actions[action].ready).onPress();
    screen.blur();
    assert.equal(f.timers.size, 0);
    await f.advance(10_000);
    assert.doesNotMatch(screen.text(), /timed out/);
  });
}

for (const failure of ['bad-json', 'missing-session']) {
  test(`Login handles ${failure} without staying busy or saving credentials`, async () => {
    const f = fixture(), screen = f.screen('login');
    screen.fill();
    f.handleRequest = async () => failure === 'bad-json'
      ? { status: 200, json: async () => { throw new Error('Invalid JSON'); } }
      : response(200, {});
    await screen.button('Log in').onPress();
    assert.equal(screen.button('Log in').disabled, false);
    assert.match(screen.text(), /invalid login response/);
    assert.doesNotMatch(screen.text(), /Can't reach/);
    assert.equal(f.raw, null);
    assert.deepEqual(screen.routes, []);
    assert.equal(f.timers.size, 0);
  });
}

test('A timed-out logout cannot clear a replacement login when its response arrives later', async () => {
  const f = fixture('ios');
  f.raw = JSON.stringify(f.saved());
  const dashboard = await f.restore('dashboard'), old = deferred();
  f.handleRequest = () => old.promise;
  const logout = dashboard.button('Log out').onPress();
  await flush();
  await f.advance(10_000);
  assert.equal(dashboard.button('Log out').disabled, false);
  await logout;
  dashboard.blur();
  const login = f.screen('login');
  login.fill();
  f.handleRequest = async () => success(f, 'login', 'replacement-token');
  await login.button('Log in').onPress();
  const stored = f.raw;
  old.resolve(response(204));
  await flush();
  assert.equal(f.raw, stored);
  assert.equal(JSON.parse(f.raw).access_token, 'replacement-token');
  assert.deepEqual(dashboard.routes, []);
  assert.deepEqual(login.routes, ['/dashboard']);
  assert.equal(f.timers.size, 0);
});
