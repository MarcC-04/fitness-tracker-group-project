const { test, assert, fixture, response, flush } = require('./helpers/frontend.cjs');

for (const platform of ['web', 'ios']) {
  for (const logoutStatus of [204, 401]) {
    test(`${platform}: cached Login requires fresh credentials after logout ${logoutStatus}`, async () => {
      const f = fixture(platform), login = f.screen('login');
      const loginResponse = () => response(200, { user: f.user, session: f.saved() });
      f.handleRequest = async () => loginResponse();
      login.fill('previous@example.com');
      await login.button('Log in').onPress();
      assert.equal(login.field('Password').value, '', 'Discard the password as soon as login succeeds');
      assert.equal(JSON.parse(f.raw).user.id, f.user.id);
      login.blur(); // Tabs keep this same screen instance mounted.

      const dashboard = await f.restore('dashboard');
      f.handleRequest = async () => response(logoutStatus);
      await dashboard.button('Log out').onPress();
      assert.equal(f.raw, null);
      assert.deepEqual(dashboard.routes, ['/']);
      dashboard.blur();

      assert.equal(login.field('Email').value, '');
      assert.equal(login.field('Password').value, '');
      const requests = f.requests.length;
      await login.button('Log in').onPress();
      assert.equal(f.requests.length, requests, 'Cached credentials must not make another login request');
      assert.equal(login.field('Password').error, 'Enter your password.');
      assert.equal(f.raw, null);

      login.field('Email').onChangeText('fresh@example.com');
      login.field('Password').onChangeText('fresh-password');
      f.handleRequest = async () => loginResponse();
      await login.button('Log in').onPress();
      assert.equal(JSON.parse(f.requests.at(-1).body).email, 'fresh@example.com');
      assert.equal(JSON.parse(f.requests.at(-1).body).password, 'fresh-password');
      assert.ok(f.raw, 'Entering fresh credentials still permits normal login');
      assert.equal(login.field('Password').value, '');
      assert.equal(f.timers.size, 0);
    });
  }

  for (const reason of ['expiry', 'unauthorized']) {
    test(`${platform}: ${reason} clears both credential drafts in a cached Login screen`, async () => {
      const f = fixture(platform);
      await f.api.saveSession(f.saved());
      const login = f.screen('login');
      login.fill();
      login.blur();
      const dashboard = await f.restore('dashboard');
      if (reason === 'expiry') await f.advance(60_000);
      else {
        f.handleRequest = async () => response(401);
        dashboard.appState('active');
        await flush();
      }
      assert.equal(f.raw, null);
      assert.deepEqual(dashboard.routes, ['/login']);
      assert.equal(login.field('Email').value, '');
      assert.equal(login.field('Password').value, '');
      const requests = f.requests.length;
      await login.button('Log in').onPress();
      assert.equal(f.requests.length, requests);
      assert.equal(f.raw, null);
      dashboard.blur();
      assert.equal(f.timers.size, 0);
    });
  }

  for (const failure of ['rejected', 'storage']) {
    test(`${platform}: ${failure} login preserves both fields for retry`, async () => {
      const f = fixture(platform), login = f.screen('login');
      login.fill();
      f.failWrite = failure === 'storage';
      f.handleRequest = async () => failure === 'rejected' ? response(401)
        : response(200, { user: f.user, session: f.saved() });
      await login.button('Log in').onPress();
      assert.equal(login.field('Email').value, 'test@example.com');
      assert.equal(login.field('Password').value, 'password123');
      assert.equal(f.raw, null);
      assert.deepEqual(login.routes, []);
      assert.equal(login.button('Log in').disabled, false);
    });
  }
}
