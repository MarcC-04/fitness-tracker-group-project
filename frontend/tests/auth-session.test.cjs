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
  if (typeof tree.type === 'function' && tree.type !== Button && tree.type !== TextField) {
    return nodes(tree.type(tree.props));
  }
  return [tree, ...nodes(tree.props?.children)];
}
function text(tree) {
  if (Array.isArray(tree)) return tree.map(text).join(' ');
  if (typeof tree === 'string' || typeof tree === 'number') return String(tree);
  if (tree && typeof tree.type === 'function' && tree.type !== Button && tree.type !== TextField) {
    return text(tree.type(tree.props));
  }
  return tree && typeof tree === 'object' ? text(tree.props?.children) : '';
}
function response(status, body = {}) { return { status, json: async () => body }; }
function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}
// Keep navigation history separate from the current stack, so a replace cannot
// pass a dismissal test just because both methods received the same pathname.
function createRouter(initialStack) {
  const stack = [...initialStack], routes = [];
  return {
    stack, routes,
    push(value) { routes.push(value); stack.push(value); },
    replace(value) { routes.push(value); stack.splice(stack.length - 1, 1, value); },
    dismissTo(value) {
      routes.push(value);
      const index = stack.lastIndexOf(value);
      if (index === -1) stack.splice(stack.length - 1, 1, value);
      else stack.splice(index + 1);
    },
    back() { if (stack.length > 1) stack.pop(); },
  };
}
function fixture(platform = 'web') {
  const f = { now: 2_000_000_000_000, raw: null, removed: 0, requests: [], profileRequests: [], allRequests: [], timers: new Map(),
    failRead: false, failWrite: false, failRemove: false };
  let nextTimer = 0;
  class Clock extends Date { static now() { return f.now; } }
  const globals = {
    Date: Clock,
    setTimeout(fn, delay) { const id = ++nextTimer; f.timers.set(id, { fn, at: f.now + delay }); return id; },
    clearTimeout(id) { f.timers.delete(id); },
    fetch: async (url, options) => {
      const call = { url, ...options };
      f.allRequests.push(call);
      // Existing auth regressions count auth requests; profile traffic has its own log.
      if (url.endsWith('/api/profile')) {
        f.profileRequests.push(call);
        return f.handleProfileRequest(url, options);
      }
      f.requests.push(call);
      return f.handleRequest(url, options);
    },
  };
  f.user = { id: 'verified-id', email: 'verified@example.com' };
  f.saved = () => ({ access_token: 'synthetic-token', expires_at: f.now / 1000 + 60,
    user: { id: 'cached-id', email: 'cached@example.com' } });
  f.handleRequest = async () => response(200, { user: f.user });
  f.profile = { goal: null, level: null, age: null, height_cm: null, weight_kg: null };
  f.handleProfileRequest = async (url, options) => {
    if (options.method === 'PUT') f.profile = { ...f.profile, ...JSON.parse(options.body) };
    return response(200, { profile: { id: f.user.id, ...f.profile } });
  };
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
  f.screen = (file = 'profile', router = createRouter([file === 'index' ? '/' : '/' + file])) => {
    let state = [], cursor = 0, focus, cleanup, listener, runningFocus, focused = false, effects = [];
    const routes = router.routes;
    let driver, renderPending = false;
    function scheduleRender() {
      if (renderPending) return;
      renderPending = true;
      queueMicrotask(() => { renderPending = false; driver?.render(); });
    }
    const hooks = {
      useState(initial) { const i = cursor++; if (!(i in state)) state[i] = initial;
        return [state[i], value => {
          const next = typeof value === 'function' ? value(state[i]) : value;
          if (!Object.is(next, state[i])) { state[i] = next; scheduleRender(); }
        }]; },
      useRef(initial) { const i = cursor++; if (!(i in state)) state[i] = { current: initial }; return state[i]; },
      useCallback(fn, deps) {
        const i = cursor++;
        if (!state[i] || deps.some((v, n) => v !== state[i].deps[n])) state[i] = { fn, deps };
        return state[i].fn;
      },
      useEffect(fn, deps) {
        const i = cursor++;
        if (!state[i] || deps.some((v, n) => v !== state[i].deps[n])) {
          const previous = state[i]; state[i] = { deps };
          effects.push(() => { previous?.cleanup?.(); state[i].cleanup = fn(); });
        }
      },
    };
    const native = { AppState: { addEventListener(event, fn) { assert.equal(event, 'change'); listener = fn;
      return { remove() { listener = undefined; } }; } },
      Pressable: 'press', ScrollView: 'scroll', Text: 'text', View: 'view', StyleSheet: { create: x => x } };
    const routing = { useRouter: () => router, useFocusEffect(fn) { focus = fn; }, Link: 'link' };
    const authentication = load('src/hooks/useAuthenticatedSession.ts', {
      react: hooks, 'react-native': native, 'expo-router': routing, '../lib/session': f.api,
    }, globals);
    const profileHook = load('src/hooks/useProfile.ts', {
      react: hooks, '../lib/session': f.api,
    }, globals);
    const SessionStatus = load('src/components/SessionStatus.tsx', {
      'react-native': native, './Button': Button, '../constants/theme': { colors: {} },
    }, globals).default;
    const Screen = load(`src/app/${file}.tsx`, {
      react: hooks, 'react-native': native, 'expo-router': routing,
      '../components/Button': Button, '../components/TextField': TextField,
      '../components/SessionStatus': SessionStatus,
      '../constants/theme': { colors: {} }, '../lib/session': f.api,
      '../hooks/useAuthenticatedSession': authentication,
      '../hooks/useProfile': profileHook,
    }, globals).default;
    driver = {
      routes, router,
      render() {
        cursor = 0; const tree = Screen();
        if (focused && focus !== runningFocus) { cleanup?.(); runningFocus = focus; cleanup = focus(); }
        const pendingEffects = effects; effects = []; pendingEffects.forEach(run => run());
        return tree;
      },
      focus() { focused = true; cleanup?.(); runningFocus = focus; cleanup = focus(); },
      blur() { focused = false; cleanup?.(); cleanup = undefined; driver.render(); },
      appState(value) { listener?.(value); },
      button(title) { const button = nodes(driver.render()).find(n => n.type === Button && n.props.title === title);
        assert.ok(button, `Missing button ${title}`); return button.props; },
      field(label) {
        const node = nodes(driver.render()).find(n => n.type === TextField && n.props.label === label);
        assert.ok(node, 'Missing field ' + label); return node.props;
      },
      option(value) {
        const node = nodes(driver.render()).find(n => n.type === 'press' && text(n) === value);
        assert.ok(node, 'Missing option ' + value); return node.props;
      },
      fill(email = 'test@example.com') { for (const node of nodes(driver.render()).filter(n => n.type === TextField)) {
        node.props.onChangeText(node.props.label === 'Email' ? email : 'password123'); } },
      text() { return text(driver.render()); },
    };
    driver.render();
    return driver;
  };
  f.restore = async (file = 'profile', router) => { const screen = f.screen(file, router); screen.focus(); await flush(); return screen; };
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
  else { assert.deepEqual(screen.routes, ['/dashboard']); assert.equal(JSON.parse(f.raw).user.id, f.user.id); }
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
      assert.deepEqual(login.routes, ['/dashboard']);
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
    f.handleRequest = async () => response(200, { user: f.user });
    pending.resolve(status === 'network' ? Promise.reject(new Error('Offline')) : response(status));
    await loggingOut; await flush();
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

for (const platform of ['web', 'ios']) {
  test(`${platform}: Home restores a verified session without showing public actions`, async () => {
    const f = fixture(platform); f.raw = JSON.stringify(f.saved());
    const pending = deferred(); f.handleRequest = () => pending.promise;
    const screen = f.screen('index');
    assert.match(screen.text(), /Checking your session/);
    assert.doesNotMatch(screen.text(), /Create an account|Train, eat/);
    screen.focus(); await flush();
    assert.deepEqual(screen.routes, []);
    assert.equal(f.requests.length, 1);
    assert.equal(f.requests[0].url, 'https://backend.invalid/api/auth/me');
    pending.resolve(response(200, { user: f.user })); await flush();
    assert.deepEqual(screen.routes, ['/dashboard']);
    assert.doesNotMatch(screen.text(), /Create an account|Train, eat/);
    screen.blur();
  });

  test(`${platform}: a reopened Dashboard displays only verified identity`, async () => {
    const f = fixture(platform); f.raw = JSON.stringify(f.saved());
    const screen = await f.restore('dashboard');
    assert.match(screen.text(), /Your dashboard/);
    assert.match(screen.text(), /verified@example.com/);
    assert.doesNotMatch(screen.text(), /cached@example.com/);
    assert.equal(f.requests[0].headers.Authorization, 'Bearer synthetic-token');
    screen.blur();
  });
}

for (const file of ['dashboard', 'profile', 'workouts']) {
  for (const value of ['missing', 'corrupt', 'expired', 'invalid']) {
    test(`${file}: direct access rejects ${value} sessions before rendering content`, async () => {
      const f = fixture();
      f.raw = value === 'missing' ? null : value === 'corrupt' ? '{broken' :
        JSON.stringify({ ...f.saved(), ...(value === 'expired' ? { expires_at: 1 } : {}) });
      f.handleRequest = async () => response(401);
      const screen = await f.restore(file);
      assert.deepEqual(screen.routes, ['/login']);
      assert.doesNotMatch(screen.text(), /Your dashboard|Your fitness profile|Workout logging|Logged in/);
      assert.equal(f.raw, null);
      assert.equal(f.requests.length, value === 'invalid' ? 1 : 0);
      screen.blur();
    });
  }
}

for (const value of [null, '{bad', JSON.stringify({ access_token: 'invalid' })]) {
  test(`Home offers public navigation with missing/corrupt session ${value}`, async () => {
    const f = fixture(); f.raw = value;
    const screen = await f.restore('index');
    screen.button('Log in'); screen.button('Create an account');
    assert.deepEqual(screen.routes, []);
    assert.equal(f.requests.filter(r => r.url.endsWith('/api/auth/me')).length, 0);
    screen.button('Log in').onPress(); assert.deepEqual(screen.routes, ['/login']);
    screen.blur();
  });
}

for (const file of ['index', 'dashboard']) {
  for (const failure of [503, 429, 'network', 'malformed']) {
    test(`${file}: temporary ${failure} verification failure preserves storage and retries`, async () => {
      const f = fixture(); f.raw = JSON.stringify(f.saved()); const stored = f.raw;
      f.handleRequest = async () => {
        if (failure === 'network') throw new Error('Offline');
        return failure === 'malformed' ? response(200, {}) : response(failure);
      };
      const screen = await f.restore(file);
      assert.match(screen.text(), /Unable to verify/);
      assert.doesNotMatch(screen.text(), /Your dashboard|Create an account|Logged in/);
      assert.equal(f.raw, stored); assert.equal(f.removed, 0); assert.deepEqual(screen.routes, []);
      f.handleRequest = async () => response(200, { user: f.user });
  f.profile = { goal: null, level: null, age: null, height_cm: null, weight_kg: null };
  f.handleProfileRequest = async (url, options) => {
    if (options.method === 'PUT') f.profile = { ...f.profile, ...JSON.parse(options.body) };
    return response(200, { profile: { id: f.user.id, ...f.profile } });
  };
      screen.button('Try again').onPress(); screen.render(); await flush();
      if (file === 'index') assert.deepEqual(screen.routes, ['/dashboard']);
      else assert.match(screen.text(), /verified@example.com/);
      screen.blur();
    });
  }
}

test('Home storage outage retries without showing public login first', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved()); f.failRead = true;
  const screen = await f.restore('index');
  assert.match(screen.text(), /device storage/); assert.doesNotMatch(screen.text(), /Create an account/);
  f.failRead = false; screen.button('Try again').onPress(); screen.render(); await flush();
  assert.deepEqual(screen.routes, ['/dashboard']); screen.blur();
});

test('Dashboard return buttons dismiss Profile and Workouts without duplicate Dashboard entries', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved());
  const router = createRouter(['/dashboard']);
  const dashboard = await f.restore('dashboard', router);
  dashboard.button('Profile').onPress();
  assert.deepEqual(router.stack, ['/dashboard', '/profile']);
  dashboard.blur();
  assert.doesNotMatch(dashboard.text(), /Logged in|Your dashboard/);
  const profile = await f.restore('profile', router);
  profile.button('Dashboard').onPress();
  assert.deepEqual(router.stack, ['/dashboard']);
  profile.blur();
  dashboard.render(); dashboard.focus(); await flush();
  dashboard.button('Workouts').onPress();
  assert.deepEqual(router.stack, ['/dashboard', '/workouts']);
  dashboard.blur();
  const workouts = await f.restore('workouts', router);
  assert.match(workouts.text(), /not available yet/);
  assert.equal(f.requests.every(r => r.url.endsWith('/api/auth/me')), true);
  workouts.button('Back to Dashboard').onPress();
  assert.deepEqual(router.stack, ['/dashboard']);
  router.back();
  assert.deepEqual(router.stack, ['/dashboard']);
  workouts.blur();
});

for (const file of ['profile', 'workouts']) {
  test(`Dashboard return supports direct entry to ${file} without a Dashboard in the stack`, async () => {
    const f = fixture(); f.raw = JSON.stringify(f.saved());
    const screen = await f.restore(file);
    screen.button(file === 'profile' ? 'Dashboard' : 'Back to Dashboard').onPress();
    assert.deepEqual(screen.router.stack, ['/dashboard']);
    screen.router.back();
    assert.deepEqual(screen.router.stack, ['/dashboard']);
    screen.blur();
  });
}
for (const logoutFrom of ['dashboard', 'profile']) {
  test(`Logout from ${logoutFrom} blocks retained screens and direct navigation`, async () => {
    const f = fixture(); f.raw = JSON.stringify(f.saved());
    const dashboard = await f.restore('dashboard');
    const current = logoutFrom === 'dashboard' ? dashboard :
      (dashboard.blur(), await f.restore('profile'));
    f.handleRequest = async () => response(204);
    await current.button('Log out').onPress();
    assert.equal(f.raw, null); assert.deepEqual(current.routes, ['/']);
    assert.doesNotMatch(current.text(), /Logged in|Your dashboard|Your fitness profile/);
    current.blur();
    dashboard.render(); dashboard.focus(); await flush();
    assert.deepEqual(dashboard.routes, logoutFrom === 'dashboard' ? ['/', '/login'] : ['/login']);
    assert.doesNotMatch(dashboard.text(), /Logged in|Your dashboard/);
    dashboard.blur();
    const direct = await f.restore('profile');
    assert.deepEqual(direct.routes, ['/login']); assert.doesNotMatch(direct.text(), /Your fitness profile/);
    direct.blur();
  });
}

test('Successful Dashboard logout cancels pending verification and ignores its late success', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved());
  const screen = await f.restore('dashboard');
  const logout = deferred(), verification = deferred();
  f.handleRequest = (url) => url.endsWith('/logout') ? logout.promise : verification.promise;
  const loggingOut = screen.button('Log out').onPress();
  screen.appState('active'); await flush();
  const request = f.requests.at(-1);
  logout.resolve(response(204)); await loggingOut;
  assert.equal(request.signal.aborted, true);
  verification.resolve(response(200, { user: f.user })); await flush();
  assert.equal(f.raw, null); assert.deepEqual(screen.routes, ['/']);
  assert.doesNotMatch(screen.text(), /Logged in|Your dashboard/);
  assert.equal(f.timers.size, 0);
  screen.blur();
});

for (const platform of ['web', 'ios']) {
  for (const result of [200, 401, 'network']) {
    test(`${platform}: stale verification ${result} recovers by verifying the replacement session`, async () => {
      const f = fixture(platform); f.raw = JSON.stringify(f.saved());
      const old = deferred(); f.handleRequest = () => old.promise;
      const screen = await f.restore('dashboard');
      const replacement = { ...f.saved(), access_token: 'new-token', expires_at: f.now / 1000 + 120 };
      await f.api.saveSession(replacement);
      const stored = f.raw;
      const currentUser = { id: 'replacement-id', email: 'replacement@example.com' };
      f.handleRequest = async (url, options) => {
        assert.equal(options.headers.Authorization, 'Bearer new-token');
        return response(200, { user: currentUser });
      };
      old.resolve(result === 'network' ? Promise.reject(new Error('Old request failed')) : response(result, { user: f.user }));
      await flush();
      assert.equal(f.raw, stored); assert.deepEqual(screen.routes, []);
      assert.match(screen.text(), /replacement@example.com/);
      assert.doesNotMatch(screen.text(), /verified@example.com|Checking your session/);
      assert.equal(f.requests.length, 2);
      // Passing the old deadline must neither sign out nor re-verify the new session.
      await f.advance(60_000);
      assert.equal(f.raw, stored); assert.deepEqual(screen.routes, []);
      assert.match(screen.text(), /replacement@example.com/);
      assert.equal(f.requests.length, 2);
      screen.appState('active'); await flush();
      assert.equal(f.requests.length, 3);
      assert.match(screen.text(), /replacement@example.com/);
      await f.advance(60_000);
      assert.deepEqual(screen.routes, ['/login']); assert.equal(f.raw, null);
      assert.doesNotMatch(screen.text(), /Logged in/);
      screen.blur();
    });
  }
}

test('An old expiry timer verifies the replacement while the old request is still pending', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved());
  const old = deferred(); f.handleRequest = () => old.promise;
  const screen = await f.restore('dashboard');
  await f.api.saveSession({ ...f.saved(), access_token: 'new-token', expires_at: f.now / 1000 + 120 });
  const stored = f.raw;
  f.handleRequest = async () => response(200, { user: f.user });
  f.profile = { goal: null, level: null, age: null, height_cm: null, weight_kg: null };
  f.handleProfileRequest = async (url, options) => {
    if (options.method === 'PUT') f.profile = { ...f.profile, ...JSON.parse(options.body) };
    return response(200, { profile: { id: f.user.id, ...f.profile } });
  };
  await f.advance(60_000);
  assert.match(screen.text(), /verified@example.com/);
  assert.equal(f.raw, stored); assert.deepEqual(screen.routes, []);
  assert.equal(f.requests.length, 2);
  assert.equal(f.requests[1].headers.Authorization, 'Bearer new-token');
  old.resolve(response(401)); await flush();
  assert.match(screen.text(), /verified@example.com/);
  assert.equal(f.raw, stored); assert.equal(f.requests.length, 2);
  screen.appState('active'); await flush();
  assert.equal(f.requests.length, 3);
  screen.blur();
});

test('A generation change during native storage read verifies only the replacement token', async () => {
  const f = fixture('ios'); f.raw = JSON.stringify(f.saved());
  const started = deferred(), release = deferred();
  const nativeRead = f.nativeRead;
  let first = true;
  f.nativeRead = async () => {
    const value = await nativeRead();
    if (first) { first = false; started.resolve(); await release.promise; }
    return value;
  };
  const screen = f.screen('dashboard'); screen.focus();
  await started.promise;
  const replacement = { ...f.saved(), access_token: 'new-token' };
  const saving = f.api.saveSession(replacement);
  release.resolve(); await saving; await flush();
  assert.match(screen.text(), /verified@example.com/);
  assert.equal(f.requests.length, 1);
  assert.equal(f.requests[0].headers.Authorization, 'Bearer new-token');
  screen.blur();
});

test('A replacement queued during invalid-session deletion recovers without a stale redirect', async () => {
  const f = fixture('ios'); f.raw = JSON.stringify(f.saved());
  const started = deferred(), release = deferred();
  const nativeDelete = f.nativeDelete;
  f.nativeDelete = async () => { started.resolve(); await release.promise; await nativeDelete(); };
  f.handleRequest = async () => response(401);
  const screen = f.screen('dashboard'); screen.focus();
  await started.promise;
  f.handleRequest = async () => response(200, { user: f.user });
  f.profile = { goal: null, level: null, age: null, height_cm: null, weight_kg: null };
  f.handleProfileRequest = async (url, options) => {
    if (options.method === 'PUT') f.profile = { ...f.profile, ...JSON.parse(options.body) };
    return response(200, { profile: { id: f.user.id, ...f.profile } });
  };
  const replacement = { ...f.saved(), access_token: 'new-token' };
  const saving = f.api.saveSession(replacement);
  release.resolve(); await saving; await flush();
  assert.equal(JSON.parse(f.raw).access_token, 'new-token');
  assert.deepEqual(screen.routes, []);
  assert.match(screen.text(), /verified@example.com/);
  assert.equal(f.requests.length, 2);
  screen.appState('active'); await flush();
  assert.equal(f.requests.length, 3);
  screen.blur();
});
for (const platform of ['web', 'ios']) {
  test(`${platform}: delayed Dashboard logout cannot clear the new Profile session`, async () => {
    const f = fixture(platform); f.raw = JSON.stringify(f.saved());
    const dashboard = await f.restore('dashboard');
    const pending = deferred(); f.handleRequest = () => pending.promise;
    const loggingOut = dashboard.button('Log out').onPress();
    dashboard.blur();
    const replacement = { ...f.saved(), access_token: 'new-token' };
    f.handleRequest = async () => response(200, { user: f.user, session: replacement });
    const login = f.screen('login'); login.fill(); await login.button('Log in').onPress();
    assert.deepEqual(login.routes, ['/dashboard']);
    const profile = await f.restore('profile'); const stored = f.raw;
    pending.resolve(response(204)); await loggingOut;
    assert.equal(f.raw, stored); assert.deepEqual(dashboard.routes, []);
    assert.match(profile.text(), /verified@example.com/); assert.deepEqual(profile.routes, []);
    profile.blur();
  });
}

test('Dashboard foreground revalidates and expiry hides authenticated content', async () => {
  const f = fixture('ios'); f.raw = JSON.stringify(f.saved());
  const screen = await f.restore('dashboard');
  screen.appState('background'); screen.appState('active'); await flush();
  assert.equal(f.requests.length, 2);
  await f.advance(60_000);
  assert.deepEqual(screen.routes, ['/login']); assert.equal(f.raw, null);
  assert.doesNotMatch(screen.text(), /Your dashboard|Logged in/);
  screen.blur();
});
for (const target of ['profile', 'workouts']) {
  test(`A blurred Dashboard logout immediately invalidates the active ${target} screen`, async () => {
    const f = fixture(); f.raw = JSON.stringify(f.saved());
    const dashboard = await f.restore('dashboard');
    const pending = deferred(); f.handleRequest = () => pending.promise;
    const loggingOut = dashboard.button('Log out').onPress();
    dashboard.blur();
    f.handleRequest = async () => response(200, { user: f.user });
  f.profile = { goal: null, level: null, age: null, height_cm: null, weight_kg: null };
  f.handleProfileRequest = async (url, options) => {
    if (options.method === 'PUT') f.profile = { ...f.profile, ...JSON.parse(options.body) };
    return response(200, { profile: { id: f.user.id, ...f.profile } });
  };
    const current = await f.restore(target);
    pending.resolve(response(204)); await loggingOut; await flush();
    assert.equal(f.raw, null);
    assert.deepEqual(dashboard.routes, []);
    assert.deepEqual(current.routes, ['/login']);
    assert.doesNotMatch(current.text(), /Your fitness profile|Workout logging|Logged in/);
    current.blur();
  });
}

test('A delayed logout invalidates its original screen if it has been refocused', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved());
  const screen = await f.restore('dashboard');
  const pending = deferred(); f.handleRequest = () => pending.promise;
  const loggingOut = screen.button('Log out').onPress();
  screen.blur();
  f.handleRequest = async () => response(200, { user: f.user });
  f.profile = { goal: null, level: null, age: null, height_cm: null, weight_kg: null };
  f.handleProfileRequest = async (url, options) => {
    if (options.method === 'PUT') f.profile = { ...f.profile, ...JSON.parse(options.body) };
    return response(200, { profile: { id: f.user.id, ...f.profile } });
  };
  screen.render(); screen.focus(); await flush();
  pending.resolve(response(204)); await loggingOut; await flush();
  assert.equal(f.raw, null); assert.deepEqual(screen.routes, ['/login']);
  assert.doesNotMatch(screen.text(), /Your dashboard|Logged in/);
  screen.blur();
});

test('A blurred logout cancels another screen verification before its late success', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved());
  const dashboard = await f.restore('dashboard');
  const logout = deferred(); f.handleRequest = () => logout.promise;
  const loggingOut = dashboard.button('Log out').onPress(); dashboard.blur();
  const verification = deferred(); f.handleRequest = () => verification.promise;
  const profile = await f.restore('profile'); const request = f.requests.at(-1);
  logout.resolve(response(204)); await loggingOut; await flush();
  assert.equal(request.signal.aborted, true);
  verification.resolve(response(200, { user: f.user })); await flush();
  assert.deepEqual(profile.routes, ['/login']); assert.equal(f.raw, null);
  assert.doesNotMatch(profile.text(), /Logged in|Your fitness profile/);
  profile.blur();
});

for (const rejected of ['expired', 'revoked']) {
  test(`Home shows public actions after rejecting a ${rejected} saved session`, async () => {
    const f = fixture();
    f.raw = JSON.stringify({ ...f.saved(), ...(rejected === 'expired' ? { expires_at: 1 } : {}) });
    f.handleRequest = async () => response(401);
    const screen = await f.restore('index');
    assert.equal(f.raw, null); assert.deepEqual(screen.routes, []);
    screen.button('Log in'); screen.button('Create an account');
    assert.equal(f.requests.filter(r => r.url.endsWith('/api/auth/me')).length, rejected === 'revoked' ? 1 : 0);
    screen.blur();
  });
}

function savedProfile(f, overrides = {}) {
  return { id: f.user.id, goal: 'Build muscle', level: 'Intermediate', age: 25,
    height_cm: 180, weight_kg: 75, ...overrides };
}
async function profileFixture() {
  const f = fixture(); f.raw = JSON.stringify(f.saved()); f.profile = savedProfile(f);
  const screen = await f.restore('profile');
  return { f, screen };
}

test('Profile waits for verified authentication, then loads with a bearer token', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved());
  const auth = deferred(), profile = deferred();
  f.handleRequest = () => auth.promise;
  f.handleProfileRequest = () => profile.promise;
  const screen = await f.restore('profile');
  assert.equal(f.profileRequests.length, 0);
  auth.resolve(response(200, { user: f.user })); await flush();
  assert.match(screen.text(), /Loading your profile/);
  assert.equal(f.profileRequests.length, 1);
  assert.equal(f.profileRequests[0].headers.Authorization, 'Bearer synthetic-token');
  assert.equal(f.profileRequests[0].method, 'GET');
  assert.doesNotMatch(screen.text(), /Profile saved/);
  screen.button('Log out');
  profile.resolve(response(200, { profile: savedProfile(f) })); await flush();
  assert.equal(screen.field('Age').value, '25');
  assert.equal(screen.field('Height (cm)').value, '180');
  assert.equal(screen.field('Weight (kg)').value, '75');
  assert.equal(screen.option('Build muscle').accessibilityState.selected, true);
  assert.equal(screen.option('Intermediate').accessibilityState.selected, true);
  screen.blur();
});

test('Profile renders null fields as empty inputs and validates the required form', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved());
  const screen = await f.restore('profile');
  for (const label of ['Age', 'Height (cm)', 'Weight (kg)']) assert.equal(screen.field(label).value, '');
  assert.equal(screen.option('Lose weight').accessibilityState.selected, false);
  await screen.button('Save profile').onPress();
  assert.match(screen.text(), /Choose a goal|Choose your fitness level/);
  assert.ok(screen.field('Age').error);
  assert.equal(f.profileRequests.length, 1);
  screen.blur();
});

test('Profile serializes numbers, saves only visible fields, and waits for confirmed success', async () => {
  const { f, screen } = await profileFixture();
  screen.option('Get fitter').onPress();
  screen.option('Advanced').onPress();
  screen.field('Age').onChangeText(' 30 ');
  screen.field('Height (cm)').onChangeText('182.5');
  screen.field('Weight (kg)').onChangeText('76.25');
  const pending = deferred(); f.handleProfileRequest = () => pending.promise;
  const save = screen.button('Save profile').onPress;
  const saving = save(); await flush();
  assert.equal(screen.button('Saving profile...').disabled, true);
  assert.equal(screen.field('Age').editable, false);
  assert.equal(screen.option('Lose weight').disabled, true);
  assert.doesNotMatch(screen.text(), /Profile saved/);
  await save();
  assert.equal(f.profileRequests.length, 2);
  const call = f.profileRequests[1];
  assert.equal(call.method, 'PUT');
  assert.equal(call.headers.Authorization, 'Bearer synthetic-token');
  assert.equal(call.headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(call.body), {
    goal: 'Get fitter', level: 'Advanced', age: 30, height_cm: 182.5, weight_kg: 76.25,
  });
  pending.resolve(response(200, { profile: savedProfile(f, JSON.parse(call.body)) })); await saving; await flush();
  assert.match(screen.text(), /Profile saved/);
  assert.equal(screen.field('Age').value, '30');
  assert.equal(screen.button('Save profile').disabled, false);
  screen.blur();
});

for (const [label, value] of [
  ['Age', '12'], ['Age', '101'], ['Age', '25.5'], ['Age', ''],
  ['Height (cm)', '49'], ['Height (cm)', '301'], ['Height (cm)', 'abc'],
  ['Weight (kg)', '19'], ['Weight (kg)', '501'], ['Weight (kg)', 'Infinity'],
]) test(`Profile rejects invalid ${label} input ${value} without a PUT`, async () => {
  const { f, screen } = await profileFixture();
  screen.field(label).onChangeText(value);
  await screen.button('Save profile').onPress();
  assert.ok(screen.field(label).error);
  assert.equal(f.profileRequests.length, 1);
  assert.doesNotMatch(screen.text(), /Profile saved/);
  screen.blur();
});

for (const values of [{ age: 13, height_cm: 50, weight_kg: 20 }, { age: 100, height_cm: 300, weight_kg: 500 }]) {
  test(`Profile accepts the API numeric boundaries ${JSON.stringify(values)}`, async () => {
    const { f, screen } = await profileFixture();
    for (const [label, value] of [['Age', values.age], ['Height (cm)', values.height_cm], ['Weight (kg)', values.weight_kg]]) {
      screen.field(label).onChangeText(String(value));
    }
    await screen.button('Save profile').onPress(); await flush();
    assert.match(screen.text(), /Profile saved/);
    assert.equal(f.profileRequests.length, 2);
    screen.blur();
  });
}

for (const failure of [500, 429, 'network', 'bad-json', 'wrong-user']) {
  test(`Profile initial loading handles ${failure} and supports retry`, async () => {
    const f = fixture(); f.raw = JSON.stringify(f.saved()); const stored = f.raw;
    f.handleProfileRequest = async () => {
      if (failure === 'network') throw new Error('Offline');
      if (failure === 'bad-json') return { status: 200, json: async () => { throw new Error('Invalid JSON'); } };
      if (failure === 'wrong-user') return response(200, { profile: savedProfile(f, { id: 'other-user' }) });
      return response(failure);
    };
    const screen = await f.restore('profile');
    assert.doesNotMatch(screen.text(), /Profile saved/);
    screen.button('Retry loading profile');
    assert.equal(f.raw, stored);
    f.handleProfileRequest = async () => response(200, { profile: savedProfile(f) });
    screen.button('Retry loading profile').onPress(); await flush();
    assert.equal(screen.field('Age').value, '25');
    assert.equal(f.profileRequests.length, 2);
    screen.blur();
  });
}

for (const failure of [400, 500, 429, 'network', 'malformed-200', 'wrong-user']) {
  test(`Profile failed save ${failure} preserves edits and permits a successful retry`, async () => {
    const { f, screen } = await profileFixture();
    screen.field('Weight (kg)').onChangeText('82.5');
    f.handleProfileRequest = async () => {
      if (failure === 'network') throw new Error('Offline');
      if (failure === 'malformed-200') return response(200, {});
      if (failure === 'wrong-user') return response(200, { profile: savedProfile(f, { id: 'other-user' }) });
      return response(failure, { error: 'Check the submitted profile.' });
    };
    await screen.button('Save profile').onPress(); await flush();
    assert.equal(screen.field('Weight (kg)').value, '82.5');
    assert.doesNotMatch(screen.text(), /Profile saved/);
    assert.equal(screen.button('Save profile').disabled, false);
    if (failure === 400) assert.match(screen.text(), /Check the submitted profile/);
    f.handleProfileRequest = async (url, options) => response(200, { profile: savedProfile(f, JSON.parse(options.body)) });
    await screen.button('Save profile').onPress(); await flush();
    assert.match(screen.text(), /Profile saved/);
    assert.equal(screen.field('Weight (kg)').value, '82.5');
    screen.blur();
  });
}

test('Saved Profile values reload after returning and remounting the screen', async () => {
  const { f, screen } = await profileFixture();
  screen.field('Weight (kg)').onChangeText('82.5');
  await screen.button('Save profile').onPress(); await flush();
  screen.blur(); screen.focus(); await flush();
  assert.equal(screen.field('Weight (kg)').value, '82.5');
  assert.equal(f.profileRequests.filter(call => call.method === 'GET').length, 2);
  screen.blur();
  const reopened = await f.restore('profile');
  assert.equal(reopened.field('Weight (kg)').value, '82.5');
  assert.equal(f.profileRequests.filter(call => call.method === 'GET').length, 3);
  reopened.blur();
});

test('Unsaved Profile edits survive a foreground authentication outage and retry', async () => {
  const { f, screen } = await profileFixture();
  screen.field('Weight (kg)').onChangeText('82.5');
  f.handleRequest = async () => response(503);
  screen.appState('active'); await flush();
  assert.match(screen.text(), /Unable to verify/);
  f.handleRequest = async () => response(200, { user: f.user });
  screen.button('Try again').onPress(); await flush();
  assert.equal(screen.field('Weight (kg)').value, '82.5');
  assert.equal(f.profileRequests.length, 1);
  screen.blur();
});

for (const method of ['GET', 'PUT']) {
  test(`Profile ${method} timeout is recoverable and retains unsaved edits`, async () => {
    const { f, screen } = await profileFixture();
    if (method === 'PUT') screen.field('Weight (kg)').onChangeText('82.5');
    f.handleProfileRequest = (url, { signal }) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('Aborted')));
    });
    let saving;
    if (method === 'PUT') saving = screen.button('Save profile').onPress();
    else { screen.blur(); screen.focus(); }
    await flush(); await f.advance(10_000); await saving;
    assert.match(screen.text(), /Unable to load|Unable to save/);
    if (method === 'PUT') assert.equal(screen.field('Weight (kg)').value, '82.5');
    else screen.button('Retry loading profile');
    screen.blur(); assert.equal(f.timers.size, 0);
  });

  test(`Profile ${method} 401 uses the existing authentication recheck`, async () => {
    const { f, screen } = await profileFixture();
    f.handleProfileRequest = async () => {
      f.handleRequest = async () => response(401);
      return response(401);
    };
    if (method === 'PUT') await screen.button('Save profile').onPress();
    else { screen.blur(); screen.focus(); }
    await flush();
    assert.deepEqual(screen.routes, ['/login']);
    assert.equal(f.raw, null);
    assert.doesNotMatch(screen.text(), /Your fitness profile|Profile saved/);
    screen.blur();
  });
}

test('A Profile GET finishing after logout cannot restore authenticated content', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved());
  const pending = deferred(); f.handleProfileRequest = () => pending.promise;
  const screen = await f.restore('profile');
  const call = f.profileRequests[0];
  f.handleRequest = async () => response(204);
  await screen.button('Log out').onPress(); await flush();
  assert.equal(call.signal.aborted, true);
  pending.resolve(response(200, { profile: savedProfile(f, { age: 88 }) })); await flush();
  assert.equal(f.raw, null);
  assert.doesNotMatch(screen.text(), /Your fitness profile|Profile saved/);
  assert.equal(f.timers.size, 0);
  screen.blur();
});

for (const method of ['GET', 'PUT']) {
  test(`A stale Profile ${method} cannot overwrite a replacement account's data`, async () => {
    const { f, screen } = await profileFixture();
    const oldUser = f.user;
    const oldRow = savedProfile(f, { age: 88 });
    const pending = deferred();
    f.handleProfileRequest = () => pending.promise;
    let saving;
    if (method === 'PUT') saving = screen.button('Save profile').onPress();
    else { screen.blur(); screen.focus(); }
    await flush();
    const oldRequest = f.profileRequests.at(-1);
    f.user = { id: 'new-user-id', email: 'new@example.com' };
    await f.api.saveSession({ ...f.saved(), access_token: 'new-token', user: f.user });
    f.handleProfileRequest = async () => response(200, { profile: savedProfile(f, { age: 19 }) });
    screen.appState('active'); await flush();
    assert.equal(oldRequest.signal.aborted, true);
    assert.equal(screen.field('Age').value, '19');
    assert.match(screen.text(), /new@example.com/);
    assert.doesNotMatch(screen.text(), new RegExp(oldUser.email));
    pending.resolve(response(200, { profile: oldRow })); await saving; await flush();
    assert.equal(screen.field('Age').value, '19');
    assert.doesNotMatch(screen.text(), /Profile saved/);
    assert.equal(JSON.parse(f.raw).access_token, 'new-token');
    screen.blur();
  });
}

test('Repeated Profile 401 with successful /me stops automatically and allows manual retry', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved());
  f.handleProfileRequest = async () => response(401);
  const screen = await f.restore('profile');
  await flush();
  assert.equal(f.requests.length, 2);
  assert.equal(f.profileRequests.length, 2);
  screen.button('Retry loading profile');
  assert.deepEqual(screen.routes, []);
  f.handleProfileRequest = async () => response(200, { profile: savedProfile(f) });
  screen.button('Retry loading profile').onPress(); await flush();
  assert.equal(screen.field('Age').value, '25');
  assert.equal(f.profileRequests.length, 3);
  screen.blur();
});

test('Profile supports a mixture of saved values and null fields', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved());
  f.profile = savedProfile(f, { level: null, age: null, height_cm: null });
  const screen = await f.restore('profile');
  assert.equal(screen.option('Build muscle').accessibilityState.selected, true);
  assert.equal(screen.option('Beginner').accessibilityState.selected, false);
  assert.equal(screen.field('Age').value, '');
  assert.equal(screen.field('Height (cm)').value, '');
  assert.equal(screen.field('Weight (kg)').value, '75');
  screen.blur();
});

test('A later Profile load failure preserves loaded values and can be retried', async () => {
  const { f, screen } = await profileFixture();
  f.handleProfileRequest = async () => response(500);
  screen.blur(); screen.focus(); await flush();
  assert.equal(screen.field('Weight (kg)').value, '75');
  screen.button('Retry loading profile');
  f.handleProfileRequest = async () => response(200, { profile: savedProfile(f, { weight_kg: 79 }) });
  screen.button('Retry loading profile').onPress(); await flush();
  assert.equal(screen.field('Weight (kg)').value, '79');
  screen.blur();
});
