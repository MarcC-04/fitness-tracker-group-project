const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

// Exercise the actual TS/TSX with in-memory storage, HTTP, clock and lifecycle adapters.
// No native runtime, accounts, environment files or external requests are used.
const compiled = new Map();
const Button = () => null;
const TextField = () => null;
function load(file, dependencies, globals) {
  if (!compiled.has(file)) {
    const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    compiled.set(file, ts.transpileModule(source, { compilerOptions: {
      module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
    } }).outputText);
  }
  const mod = { exports: {} };
  vm.runInNewContext(compiled.get(file), {
    exports: mod.exports, module: mod,
    require(id) {
      if (id in dependencies) return dependencies[id];
      if (id === 'react/jsx-runtime') return require(id);
      throw new Error(`Unexpected test import: ${id}`);
    },
    process: { env: { EXPO_PUBLIC_API_URL: 'https://backend.invalid' } },
    AbortController,
    ...globals,
  }, { filename: file });
  return mod.exports;
}
const flush = () => new Promise(resolve => setImmediate(resolve));
function nodes(tree) {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!tree || typeof tree !== 'object') return [];
  return [tree, ...nodes(tree.props?.children)];
}
function text(tree) {
  if (Array.isArray(tree)) return tree.map(text).join(' ');
  if (typeof tree === 'string' || typeof tree === 'number') return String(tree);
  return tree && typeof tree === 'object' ? text(tree.props?.children) : '';
}
function response(status, body = {}) { return { status, json: async () => body }; }
function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}
function fixture(platform = 'web') {
  const f = { now: 2_000_000_000_000, raw: null, removed: 0, requests: [], timers: new Map(),
    failRead: false, failWrite: false, failRemove: false };
  let nextTimer = 0;
  class Clock extends Date { static now() { return f.now; } }
  const globals = {
    Date: Clock,
    setTimeout(fn, delay) { const id = ++nextTimer; f.timers.set(id, { fn, at: f.now + delay }); return id; },
    clearTimeout(id) { f.timers.delete(id); },
    fetch: async (url, options) => {
      f.requests.push({ url, ...options });
      return f.handleRequest(url, options);
    },
  };
  f.user = { id: 'verified-id', email: 'verified@example.com' };
  f.saved = () => ({ access_token: 'synthetic-token', expires_at: f.now / 1000 + 60,
    user: { id: 'cached-id', email: 'cached@example.com' } });
  f.handleRequest = async () => response(200, { user: f.user });
  const storage = {
    getItem() { if (f.failRead) throw new Error('Storage read failed'); return f.raw; },
    setItem(key, value) { assert.equal(key, 'auth_session'); if (f.failWrite) throw new Error('Storage write failed'); f.raw = value; },
    removeItem() { f.removed++; if (f.failRemove) throw new Error('Storage delete failed'); f.raw = null; },
  };
  f.nativeRead = async () => storage.getItem();
  f.nativeWrite = async (key, value) => storage.setItem(key, value);
  f.nativeDelete = async () => storage.removeItem();
  f.api = load('src/lib/session.ts', {
    'react-native': { Platform: { OS: platform } },
    'expo-secure-store': {
      getItemAsync: () => f.nativeRead(),
      setItemAsync: (key, value) => f.nativeWrite(key, value),
      deleteItemAsync: () => f.nativeDelete(),
    },
  }, { ...globals, localStorage: storage });
  f.advance = async (ms, fire = true) => {
    const target = f.now + ms;
    if (fire) {
      while (true) {
        const next = [...f.timers].filter(([, timer]) => timer.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        f.now = next[1].at; f.timers.delete(next[0]); next[1].fn(); await flush();
      }
    }
    f.now = target;
    await flush();
  };
  f.screen = (file = 'profile') => {
    let state = [], cursor = 0, focus, cleanup, listener, memo, runningFocus, focused = false;
    const routes = [];
    const router = { replace: value => routes.push(value), push: value => routes.push(value) };
    const hooks = {
      useState(initial) { const i = cursor++; if (!(i in state)) state[i] = initial;
        return [state[i], value => { state[i] = typeof value === 'function' ? value(state[i]) : value; }]; },
      useRef(initial) { const i = cursor++; if (!(i in state)) state[i] = { current: initial }; return state[i]; },
      useCallback(fn, deps) { if (!memo || deps.some((v, i) => v !== memo.deps[i])) memo = { fn, deps }; return memo.fn; },
    };
    const Screen = load(`src/app/${file}.tsx`, {
      react: hooks,
      'react-native': { AppState: { addEventListener(event, fn) { assert.equal(event, 'change'); listener = fn;
        return { remove() { listener = undefined; } }; } },
        Pressable: 'press', ScrollView: 'scroll', Text: 'text', View: 'view', StyleSheet: { create: x => x } },
      'expo-router': { useRouter: () => router, useFocusEffect(fn) { focus = fn; }, Link: 'link' },
      '../components/Button': Button, '../components/TextField': TextField,
      '../constants/theme': { colors: {} }, '../lib/session': f.api,
    }, globals).default;
    const driver = {
      routes,
      render() {
        cursor = 0; const tree = Screen();
        if (focused && focus !== runningFocus) { cleanup?.(); runningFocus = focus; cleanup = focus(); }
        return tree;
      },
      focus() { focused = true; cleanup?.(); runningFocus = focus; cleanup = focus(); },
      blur() { focused = false; cleanup?.(); cleanup = undefined; },
      appState(value) { listener?.(value); },
      button(title) { const button = nodes(driver.render()).find(n => n.type === Button && n.props.title === title);
        assert.ok(button, `Missing button ${title}`); return button.props; },
      fill(email = 'test@example.com') { for (const node of nodes(driver.render()).filter(n => n.type === TextField)) {
        node.props.onChangeText(node.props.label === 'Email' ? email : 'password123'); } },
      text() { return text(driver.render()); },
    };
    driver.render();
    return driver;
  };
  f.restore = async () => { const screen = f.screen(); screen.focus(); await flush(); return screen; };
  return f;
}

for (const platform of ['web', 'ios']) {
  test(`${platform}: save/read/clear roundtrip`, async () => {
    const f = fixture(platform); const saved = f.saved();
    await f.api.saveSession(saved);
    assert.equal(JSON.stringify(await f.api.getSession()), JSON.stringify(saved));
    await f.api.clearSession(); assert.equal(f.raw, null);
  });
  test(`${platform}: missing session is harmless`, async () => {
    const f = fixture(platform); assert.equal(await f.api.getSession(), null); assert.equal(f.removed, 0);
  });
  const corrupt = [
    ['malformed JSON', '{bad'], ['empty storage', ''], ['null', 'null'], ['array', '[]'],
    ['primitive', '42'], ['missing fields', '{}'],
    ['missing token', { access_token: undefined }],
    ['empty token', { access_token: '' }], ['token whitespace', { access_token: 'bad\ntoken' }],
    ['missing user', { user: undefined }], ['null user', { user: null }],
    ['incomplete user', { user: { id: 'id' } }], ['wrong user fields', { user: { id: 1, email: [] } }],
    ['string expiry', { expires_at: '2000000060' }], ['null expiry', { expires_at: null }],
    ['missing expiry', { expires_at: undefined }], ['negative expiry', { expires_at: -1 }],
    ['zero expiry', { expires_at: 0 }], ['fractional expiry', { expires_at: 2_000_000_060.5 }],
    ['unsafe expiry', { expires_at: Number.MAX_SAFE_INTEGER }],
    ['expired', { expires_at: 1 }], ['exact expiry', { expires_at: 2_000_000_000 }],
  ];
  for (const [name, value] of corrupt) test(`${platform}: discards ${name}`, async () => {
    const f = fixture(platform);
    f.raw = typeof value === 'string' ? value : JSON.stringify({ ...f.saved(), ...value });
    assert.equal(await f.api.getSession(), null); assert.equal(f.raw, null); assert.equal(f.removed, 1);
  });
  test(`${platform}: read failure is recoverable, not invalid credentials`, async () => {
    const f = fixture(platform); f.raw = JSON.stringify(f.saved()); f.failRead = true;
    await assert.rejects(f.api.getSession(), f.api.SessionStorageError); assert.equal(f.removed, 0);
  });
  test(`${platform}: invalid data remains harmless if deletion fails`, async () => {
    const f = fixture(platform); f.raw = '{}'; f.failRemove = true;
    assert.equal(await f.api.getSession(), null);
  });
  test(`${platform}: write and delete failures are reported`, async () => {
    const f = fixture(platform); f.failWrite = true; f.failRemove = true;
    await assert.rejects(f.api.saveSession(f.saved()), f.api.SessionStorageError);
    await assert.rejects(f.api.clearSession(), f.api.SessionStorageError);
  });
  test(`${platform}: invalid saves never reach storage`, async () => {
    const f = fixture(platform);
    for (const value of [null, {}, { ...f.saved(), expires_at: NaN }, { ...f.saved(), expires_at: Infinity }]) {
      await assert.rejects(f.api.saveSession(value), f.api.SessionStorageError);
    }
    assert.equal(f.raw, null);
  });
}

test('Profile waits for /me and displays the verified identity', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved()); const pending = deferred();
  f.handleRequest = () => pending.promise;
  const screen = await f.restore(); assert.match(screen.text(), /Checking/); assert.doesNotMatch(screen.text(), /Logged in/);
  assert.equal(f.requests[0].url, 'https://backend.invalid/api/auth/me');
  assert.equal(f.requests[0].method, 'GET'); assert.equal(f.requests[0].headers.Authorization, 'Bearer synthetic-token');
  pending.resolve(response(200, { user: f.user })); await flush();
  assert.match(screen.text(), /verified@example.com/); assert.doesNotMatch(screen.text(), /cached@example.com/);
  screen.blur(); assert.equal(f.timers.size, 0);
});
for (const raw of [null, '{}', '{bad', 'null']) test(`Profile safely redirects for stored ${raw}`, async () => {
  const f = fixture(); f.raw = raw; const screen = await f.restore();
  assert.deepEqual(screen.routes, ['/login']); assert.equal(f.requests.length, 0); assert.doesNotMatch(screen.text(), /Logged in/);
});
for (const failure of ['401', '401-delete-failure', '503', '429', 'network', 'malformed-200', 'bad-json']) {
  test(`Profile handles verification ${failure}`, async () => {
    const f = fixture(); f.raw = JSON.stringify(f.saved()); const stored = f.raw;
    f.failRemove = failure === '401-delete-failure';
    f.handleRequest = async () => {
      if (failure === 'network') throw new Error('Offline');
      if (failure === 'bad-json') return { status: 200, json: async () => { throw new Error('Bad JSON'); } };
      if (failure === 'malformed-200') return response(200, { user: { id: 'id' } });
      return response(Number(failure.split('-')[0]));
    };
    const screen = await f.restore();
    if (failure.startsWith('401')) { assert.deepEqual(screen.routes, ['/login']); assert.ok(f.removed); }
    else { assert.deepEqual(screen.routes, []); assert.equal(f.raw, stored); assert.equal(f.removed, 0);
      assert.match(screen.text(), /Unable to verify/); screen.button('Try again'); }
    assert.doesNotMatch(screen.text(), /Logged in/); screen.blur();
  });
}
test('Profile storage failure offers retry without deleting credentials', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved()); f.failRead = true;
  const screen = await f.restore(); assert.match(screen.text(), /device storage/);
  assert.equal(f.removed, 0); assert.deepEqual(screen.routes, []); assert.equal(f.requests.length, 0);
  f.failRead = false; screen.button('Try again').onPress(); screen.render(); await flush();
  assert.match(screen.text(), /verified@example.com/); screen.blur();
});
test('Profile retry recovers from a service outage', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved()); f.handleRequest = async () => response(503);
  const screen = await f.restore(); f.handleRequest = async () => response(200, { user: f.user });
  screen.button('Try again').onPress(); screen.render(); await flush();
  assert.match(screen.text(), /verified@example.com/); assert.equal(f.requests.length, 2); screen.blur();
});
test('Profile expires exactly on the deadline while open', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved()); const screen = await f.restore();
  await f.advance(59_999); assert.deepEqual(screen.routes, []);
  await f.advance(1); assert.deepEqual(screen.routes, ['/login']); assert.equal(f.raw, null);
  assert.doesNotMatch(screen.text(), /Logged in/); assert.equal(f.timers.size, 0); screen.blur();
});
test('Expiry still redirects while /me is pending and ignores its late response', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved()); const pending = deferred(); f.handleRequest = () => pending.promise;
  const screen = await f.restore(); await f.advance(60_000);
  assert.deepEqual(screen.routes, ['/login']); pending.resolve(response(200, { user: f.user })); await flush();
  assert.doesNotMatch(screen.text(), /Logged in/); screen.blur();
});
test('Foreground rechecks expiry after suspended timers', async () => {
  const f = fixture('ios'); f.raw = JSON.stringify(f.saved()); const screen = await f.restore();
  screen.appState('background'); await f.advance(60_000, false); screen.appState('active'); await flush();
  assert.deepEqual(screen.routes, ['/login']); assert.equal(f.raw, null); screen.blur();
});
test('Foreground re-verifies a still-unexpired token and handles 401', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved()); const screen = await f.restore();
  f.handleRequest = async () => response(401); screen.appState('active'); await flush();
  assert.equal(f.requests.length, 2); assert.deepEqual(screen.routes, ['/login']); screen.blur();
});
test('Screen refocus re-verifies the session', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved()); const screen = await f.restore();
  screen.blur(); assert.equal(f.timers.size, 0); screen.render(); screen.focus(); await flush();
  assert.equal(f.requests.length, 2); assert.match(screen.text(), /verified@example.com/); screen.blur();
});
test('An older /me response cannot override a newer foreground verification', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved()); const old = deferred(); f.handleRequest = () => old.promise;
  const screen = await f.restore(); f.handleRequest = async () => response(200, { user: f.user });
  screen.appState('active'); await flush(); old.resolve(response(401)); await flush();
  assert.deepEqual(screen.routes, []); assert.match(screen.text(), /verified@example.com/); screen.blur();
});
test('Late responses after screen blur are ignored and listeners/timers removed', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved()); const pending = deferred(); f.handleRequest = () => pending.promise;
  const screen = await f.restore(); screen.blur();
  assert.equal(f.requests[0].signal.aborted, true); assert.equal(f.timers.size, 0);
  pending.resolve(response(401)); screen.appState('active'); await flush();
  assert.deepEqual(screen.routes, []); assert.equal(f.requests.length, 1); assert.equal(f.removed, 0);
});
test('A verification timeout offers retry and preserves storage until expiry', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved()); const stored = f.raw;
  f.handleRequest = (url, { signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(new Error('Aborted'))));
  const screen = await f.restore(); await f.advance(10_000);
  assert.match(screen.text(), /Unable to verify/); assert.equal(f.raw, stored); assert.deepEqual(screen.routes, []);
  await f.advance(50_000); assert.deepEqual(screen.routes, ['/login']); screen.blur();
});
test('Long expiries do not overflow the timer and cause immediate signout', async () => {
  const f = fixture(); f.raw = JSON.stringify({ ...f.saved(), expires_at: f.now / 1000 + 3_000_000 });
  const screen = await f.restore(); assert.equal([...f.timers.values()][0].at - f.now, 2_147_483_647);
  await f.advance(2_147_483_647); assert.deepEqual(screen.routes, []); screen.blur();
});
for (const status of [204, 401, 429, 503]) test(`Logout preserves HTTP ${status} handling`, async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved()); const screen = await f.restore();
  f.handleRequest = async () => response(status); await screen.button('Log out').onPress();
  assert.equal(f.requests.at(-1).url, 'https://backend.invalid/api/auth/logout');
  assert.equal(f.requests.at(-1).method, 'POST');
  if (status === 204 || status === 401) { assert.equal(f.raw, null); assert.deepEqual(screen.routes, ['/']); }
  else { assert.ok(f.raw); assert.deepEqual(screen.routes, []); assert.match(screen.text(), status === 429 ? /Too many/ : /unavailable/); }
  screen.blur();
});
test('Logout reports storage errors distinctly', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved()); const screen = await f.restore();
  f.failRemove = true; f.handleRequest = async () => response(204); await screen.button('Log out').onPress();
  assert.match(screen.text(), /Unable to clear/); assert.deepEqual(screen.routes, []); screen.blur();
});
for (const failWrite of [false, true]) test(`Login 200 with storage failure=${failWrite}`, async () => {
  const f = fixture(); f.failWrite = failWrite;
  f.handleRequest = async () => response(200, { user: f.user, session: f.saved() });
  const screen = f.screen('login'); screen.fill('  test@example.com  '); await screen.button('Log in').onPress();
  assert.equal(JSON.parse(f.requests[0].body).email, 'test@example.com');
  if (failWrite) { assert.match(screen.text(), /Unable to save/); assert.deepEqual(screen.routes, []); }
  else { assert.deepEqual(screen.routes, ['/profile']); assert.equal(JSON.parse(f.raw).user.id, f.user.id); }
});
for (const status of [400, 401, 429, 503]) test(`Login preserves HTTP ${status} handling`, async () => {
  const f = fixture(); f.handleRequest = async () => response(status); const screen = f.screen('login');
  screen.fill(); await screen.button('Log in').onPress(); assert.deepEqual(screen.routes, []); assert.equal(f.raw, null);
  assert.match(screen.text(), {400: /check your email/, 401: /Incorrect email/, 429: /Too many/, 503: /unavailable/}[status]);
});
for (const status of [202, 400, 429, 503]) test(`Signup preserves HTTP ${status} handling with generic acceptance`, async () => {
  const f = fixture(); f.handleRequest = async () => response(status); const screen = f.screen('signup');
  screen.fill(); await screen.button('Sign up').onPress(); assert.equal(f.raw, null);
  assert.match(screen.text(), {202: /Registration request received/, 400: /check your email/, 429: /Too many/, 503: /unavailable/}[status]);
  assert.doesNotMatch(screen.text(), /Account created!/);
  if (status === 202) { screen.button('Go to Log in').onPress(); assert.deepEqual(screen.routes, ['/login']); }
});
for (const file of ['login', 'signup']) test(`${file}: MR !11 email validation remains intact`, async () => {
  const f = fixture(); const screen = f.screen(file); screen.fill('a@@b.com');
  await screen.button(file === 'login' ? 'Log in' : 'Sign up').onPress(); assert.equal(f.requests.length, 0);
});

test('A token expiring during the /me response body is rejected', async () => {
  const f = fixture(); const saved = f.saved();
  f.handleRequest = async () => ({ status: 200, json: async () => {
    f.now = saved.expires_at * 1000;
    return { user: f.user };
  } });
  assert.equal(await f.api.verifySession(saved, new AbortController().signal), null);
});
test('An outage on foreground preserves credentials until retry or local expiry', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved()); const stored = f.raw;
  const screen = await f.restore(); f.handleRequest = async () => response(503);
  screen.appState('active'); await flush();
  assert.match(screen.text(), /Unable to verify/); assert.equal(f.raw, stored); assert.deepEqual(screen.routes, []);
  await f.advance(60_000); assert.deepEqual(screen.routes, ['/login']); screen.blur();
});


for (const platform of ['web', 'ios']) {
  for (const status of [204, 401]) {
    test(`${platform}: delayed logout ${status} cannot affect a login after expiry`, async () => {
      const f = fixture(platform);
      f.raw = JSON.stringify(f.saved());
      const oldProfile = await f.restore();
      const pending = deferred();
      f.handleRequest = () => pending.promise;
      const loggingOut = oldProfile.button('Log out').onPress();
      await f.advance(60_000);
      assert.deepEqual(oldProfile.routes, ['/login']);
      oldProfile.blur();

      // Exercise the real login handler and its storage write, not a fabricated state update.
      const newSession = { ...f.saved(), access_token: 'new-synthetic-token' };
      f.handleRequest = async () => response(200, { user: f.user, session: newSession });
      const login = f.screen('login');
      login.fill();
      await login.button('Log in').onPress();
      assert.deepEqual(login.routes, ['/profile']);
      const stored = f.raw;
      const newProfile = await f.restore();
      assert.match(newProfile.text(), /verified@example.com/);

      pending.resolve(response(status));
      await loggingOut;
      assert.equal(f.raw, stored);
      assert.deepEqual(oldProfile.routes, ['/login']);
      assert.deepEqual(newProfile.routes, []);
      assert.match(newProfile.text(), /verified@example.com/);
      newProfile.blur();
    });
  }
}

for (const status of [204, 401, 429, 503, 'network']) {
  test(`A changed session suppresses stale logout ${status} even without screen blur`, async () => {
    const f = fixture(); f.raw = JSON.stringify(f.saved());
    const screen = await f.restore();
    const pending = deferred(); f.handleRequest = () => pending.promise;
    const loggingOut = screen.button('Log out').onPress();
    await f.api.saveSession({ ...f.saved(), access_token: 'replacement-token' });
    const stored = f.raw;
    pending.resolve(status === 'network' ? Promise.reject(new Error('Offline')) : response(status));
    await loggingOut;
    assert.equal(f.raw, stored); assert.deepEqual(screen.routes, []);
    assert.doesNotMatch(screen.text(), /Too many|unavailable|Can't reach|Unable to clear/);
    assert.equal(screen.button('Log out').disabled, false);
    screen.blur();
  });
}

test('A newer save of the same token also invalidates a pending logout', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved());
  const screen = await f.restore(); const pending = deferred();
  f.handleRequest = () => pending.promise;
  const loggingOut = screen.button('Log out').onPress();
  await f.api.saveSession({ ...f.saved(), user: f.user });
  const stored = f.raw;
  pending.resolve(response(204)); await loggingOut;
  assert.equal(f.raw, stored); assert.deepEqual(screen.routes, []); screen.blur();
});

test('Logout checks the stored token even when the in-memory generation is unchanged', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved());
  const screen = await f.restore(); const pending = deferred();
  f.handleRequest = () => pending.promise;
  const loggingOut = screen.button('Log out').onPress();
  f.raw = JSON.stringify({ ...f.saved(), access_token: 'externally-replaced-token' });
  const stored = f.raw;
  pending.resolve(response(204)); await loggingOut;
  assert.equal(f.raw, stored); assert.deepEqual(screen.routes, []); screen.blur();
});

test('Blurred Profile can finish clearing its own session without navigating', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved()); const screen = await f.restore();
  const pending = deferred(); f.handleRequest = () => pending.promise;
  const loggingOut = screen.button('Log out').onPress(); screen.blur();
  pending.resolve(response(204)); await loggingOut;
  assert.equal(f.raw, null); assert.deepEqual(screen.routes, []);
});

test('A native login queued during the logout storage read prevents deletion', async () => {
  const f = fixture('ios'); f.raw = JSON.stringify(f.saved()); const screen = await f.restore();
  const readStarted = deferred(), releaseRead = deferred();
  const nativeRead = f.nativeRead;
  f.nativeRead = async () => {
    const value = await nativeRead(); readStarted.resolve(); await releaseRead.promise; return value;
  };
  f.handleRequest = async () => response(204);
  const loggingOut = screen.button('Log out').onPress();
  await readStarted.promise;
  const replacement = { ...f.saved(), access_token: 'replacement-token' };
  const saving = f.api.saveSession(replacement);
  releaseRead.resolve(); await Promise.all([loggingOut, saving]);
  assert.equal(JSON.parse(f.raw).access_token, replacement.access_token);
  assert.equal(f.removed, 0); assert.deepEqual(screen.routes, []); screen.blur();
});

for (const deleteFails of [false, true]) {
  test(`Native login waits for pending logout deletion; deletion failure=${deleteFails}`, async () => {
    const f = fixture('ios'); f.raw = JSON.stringify(f.saved()); const screen = await f.restore();
    const deleteStarted = deferred(), releaseDelete = deferred();
    const nativeDelete = f.nativeDelete;
    const order = [];
    f.nativeDelete = async () => {
      deleteStarted.resolve(); await releaseDelete.promise;
      order.push('delete');
      if (deleteFails) throw new Error('Native delete failed');
      await nativeDelete();
    };
    const nativeWrite = f.nativeWrite;
    f.nativeWrite = async (key, value) => { order.push('write'); await nativeWrite(key, value); };
    f.handleRequest = async () => response(204);
    const loggingOut = screen.button('Log out').onPress();
    await deleteStarted.promise;
    const replacement = { ...f.saved(), access_token: 'replacement-token' };
    let saved = false;
    const saving = f.api.saveSession(replacement).then(() => { saved = true; });
    await flush(); assert.equal(saved, false); assert.deepEqual(order, []);
    releaseDelete.resolve(); await Promise.all([loggingOut, saving]);
    assert.deepEqual(order, ['delete', 'write']);
    assert.equal(JSON.parse(f.raw).access_token, replacement.access_token);
    assert.deepEqual(screen.routes, []);
    assert.doesNotMatch(screen.text(), /Unable to clear/); screen.blur();
  });
}

test('Conditional logout storage-read failure is reported and the queue recovers', async () => {
  const f = fixture('ios'); f.raw = JSON.stringify(f.saved()); const screen = await f.restore();
  f.failRead = true; f.handleRequest = async () => response(204);
  await screen.button('Log out').onPress();
  assert.match(screen.text(), /Unable to clear/); assert.deepEqual(screen.routes, []); assert.ok(f.raw);
  f.failRead = false;
  await f.api.saveSession({ ...f.saved(), access_token: 'replacement-token' });
  assert.equal((await f.api.getSession()).access_token, 'replacement-token'); screen.blur();
});

test('A failed login write does not poison later storage operations', async () => {
  const f = fixture('ios'); f.failWrite = true;
  await assert.rejects(f.api.saveSession(f.saved()), f.api.SessionStorageError);
  f.failWrite = false; await f.api.saveSession(f.saved());
  assert.ok(await f.api.getSession()); await f.api.clearSession(); assert.equal(f.raw, null);
});
