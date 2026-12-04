const { test, assert, fixture, response, deferred, flush } = require('./helpers/frontend.cjs');
const result = (status, body) => ({ ...response(status, body), ok: status >= 200 && status < 300 });
const input = screen => screen.nodes().find(n => n.type === 'input' && n.props.accessibilityLabel === 'Message to coach').props;
async function setup(platform = 'web') {
  const f = fixture(platform); f.raw = JSON.stringify(f.saved());
  const requests = []; f.handleChatRequest = async (url, options) => { requests.push({ url, ...options }); return result(200, { reply: 'Try a short walk today.' }); };
  const screen = await f.restore('aisupportbot'); return { f, requests, screen };
}
function assertReady(screen) { input(screen).onChangeText('Next question'); assert.equal(screen.button('Send message').disabled, false); }
function send(screen, message = 'hello') { input(screen).onChangeText(message); return screen.button('Send message').onPress(); }

for (const platform of ['web','ios','android']) test(`${platform}: coach uses configured backend, verified bearer token and user-first conversation`, async () => {
  const { f, requests, screen } = await setup(platform);
  await send(screen); await flush();
  assert.equal(requests.length, 1); assert.equal(requests[0].url, 'https://backend.invalid/api/chat');
  assert.equal(requests[0].headers.Authorization, 'Bearer synthetic-token');
  assert.deepEqual(JSON.parse(requests[0].body), { messages: [{ role: 'user', text: 'hello' }] });
  assert.match(screen.text(), /Try a short walk today/); assertReady(screen);
  await send(screen, 'What next?');
  assert.deepEqual(JSON.parse(requests[1].body).messages.map(m => m.role), ['user','model','user']);
  assert.equal(f.allRequests.filter(r => r.url.includes('generativelanguage') || r.url.includes('googleapis')).length, 0);
  screen.blur();
});
test('Coach requires session verification and does not send while signed out', async () => {
  const f = fixture(); const screen = await f.restore('aisupportbot');
  assert.deepEqual(screen.routes, ['/login']); assert.equal(f.allRequests.length, 0);
  assert.doesNotMatch(screen.text(), /Hey! I.m Greg/); screen.blur();
});
for (const [status, code, message] of [[503,'COACH_NOT_CONFIGURED',/not configured.*GEMINI_API_KEY/],
  [503,'COACH_CONFIGURATION_ERROR',/credentials.*model/],[429,'COACH_RATE_LIMITED',/quota or rate limit/],
  [504,'COACH_TIMEOUT',/too long/],[502,'COACH_UPSTREAM_ERROR',/service is unavailable/],
  [502,'COACH_EMPTY_REPLY',/rephrase/],[500,'UNKNOWN',/could not be completed/]]) test(`Coach distinguishes ${code} from a network failure`, async () => {
    const { f, screen } = await setup();
    f.handleChatRequest = async () => result(status, { code, error: 'PRIVATE_DIAGNOSTIC' });
    await send(screen); assert.match(screen.text(), message);
    assert.doesNotMatch(screen.text(), /Could not reach|PRIVATE_DIAGNOSTIC/);
    assertReady(screen); screen.blur();
});
test('Actual network failures receive connection guidance and error bubbles stay out of subsequent history', async () => {
  const { f, screen } = await setup(); f.handleChatRequest = async () => { throw new TypeError('Network failed'); };
  await send(screen); assert.match(screen.text(), /Could not reach the backend/);
  let body; f.handleChatRequest = async (url, options) => { body = JSON.parse(options.body); return result(200, { reply: 'Hello!' }); };
  await send(screen, 'Try again');
  assert.deepEqual(body.messages, [{ role: 'user', text: 'hello\nTry again' }]);
  assert.doesNotMatch(JSON.stringify(body), /Could not reach|completedThisWeek|weeklyTargetSessions/); screen.blur();
});
for (const body of [{}, { reply: '' }, { reply: 123 }]) test(`Malformed coach success is not a connection failure: ${JSON.stringify(body)}`, async () => {
  const { f, screen } = await setup(); f.handleChatRequest = async () => result(200, body);
  await send(screen); assert.match(screen.text(), /invalid coach response/); screen.blur();
});
test('Coach handles an HTML error response without leaking it or calling it a network failure', async () => {
  const { f, screen } = await setup();
  f.handleChatRequest = async () => ({ status: 500, ok: false, json: async () => { throw new SyntaxError('PRIVATE_HTML_BODY'); } });
  await send(screen); assert.match(screen.text(), /could not be completed/); assert.doesNotMatch(screen.text(), /Could not reach|PRIVATE_HTML_BODY/); screen.blur();
});
test('Repeated send presses issue one coach request and empty input issues none', async () => {
  const { f, screen } = await setup(), pending = deferred(); let calls = 0;
  f.handleChatRequest = () => { calls++; return pending.promise; };
  await send(screen, '   '); assert.equal(calls, 0);
  input(screen).onChangeText('hello'); const button = screen.button('Send message');
  const first = button.onPress(); const second = button.onPress(); assert.equal(calls, 1);
  pending.resolve(result(200, { reply: 'Hello!' })); await Promise.all([first,second]);
  assertReady(screen); screen.blur();
});
test('Coach has a bounded timeout even when transport ignores abort', async () => {
  const { f, screen } = await setup(); f.handleChatRequest = () => new Promise(() => {});
  const pending = send(screen); await f.advance(25_000); await pending;
  assert.match(screen.text(), /too long/); assertReady(screen);
  assert.equal(f.allRequests.at(-1).signal.aborted, true); screen.blur();
});
test('Coach 401 revalidates the session and expires through the existing login flow', async () => {
  const { f, screen } = await setup(); f.handleChatRequest = async () => result(401, {});
  f.handleRequest = async () => response(401); await send(screen); await flush();
  assert.equal(f.raw, null); assert.deepEqual(screen.routes, ['/login']); screen.blur();
});
test('A delayed coach reply cannot appear for a replacement account', async () => {
  const { f, screen } = await setup(), gate = deferred();
  f.handleChatRequest = () => gate.promise; const pending = send(screen, 'Private old question');
  await f.api.saveSession({ ...f.saved(), access_token: 'replacement-token', user: { id: 'replacement', email: 'new@example.com' } });
  screen.appState('active'); await flush();
  gate.resolve(result(200, { reply: 'Private old reply' })); await pending; await flush();
  assert.doesNotMatch(screen.text(), /Private old question|Private old reply/);
  assertReady(screen); screen.blur();
});

test('Clearing a session cancels a coach request and deadline even if transport ignores abort', async () => {
  const { f, screen } = await setup(); f.handleChatRequest = () => new Promise(() => {});
  const pending = send(screen, 'Private question');
  await f.api.clearSession(); await flush(); await pending;
  assert.deepEqual(screen.routes, ['/login']); assert.equal(f.timers.size, 0);
  assert.doesNotMatch(screen.text(), /Private question/); screen.blur();
});

for (const platform of ['web','ios','android']) test(`${platform}: AI Coach is reachable through Profile and Home without an extra tab`, async () => {
  const f = fixture(platform); f.raw = JSON.stringify(f.saved());
  const profile = await f.restore('profile');
  assert.equal(profile.routeOptions('aisupportbot').href, null);
  assert.equal(profile.tabs().length,5);
  profile.button('AI Fitness Coach').onPress(); assert.equal(profile.routes.at(-1),'/aisupportbot');
  const shortcut = profile.routeOptions('dashboard').headerRight();
  assert.equal(shortcut.props.accessibilityLabel,'Open AI Fitness Coach'); shortcut.props.onPress();
  assert.equal(profile.routes.at(-1),'/aisupportbot'); profile.blur();
});
