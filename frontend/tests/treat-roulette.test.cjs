const { test, assert, fixture, response, deferred, flush, load } = require('./helpers/frontend.cjs');
const settle = async () => { await flush(); await flush(); };
const budgetLib = load('src/lib/budget.ts', { './session': {} }, {});
const api = load('src/lib/treatRoulette.ts', { './budget': budgetLib }, {});
const plain = value => JSON.parse(JSON.stringify(value));
function summary(week, target = 6000, spent = 1234) {
  return { week_start: week, week_end: budgetLib.shiftDate(week, 6), weekly_budget_cents: target, total_spent_cents: spent,
    remaining_budget_cents: target === null ? null : target - spent, over_budget: target === null ? null : spent > target };
}
function server(f, target = 6000, spent = 1234) {
  const store = { target, spent };
  store.handler = async url => {
    const week = new URL(url).searchParams.get('week');
    return response(200, summary(week, store.target, store.spent));
  };
  f.handleBudgetRequest = store.handler;
  return store;
}
async function setup({ target = 6000, spent = 1234, platform = 'web', width = 1100, reduced = true } = {}) {
  const f = fixture(platform); f.raw = JSON.stringify(f.saved());
  f.viewport = { width, height: 844, fontScale: 1 }; f.reducedMotion = reduced;
  const store = server(f, target, spent);
  const screen = await f.restore('treat-roulette'); await settle();
  return { f, screen, store };
}
function noWrites(f) {
  const writes = f.allRequests.filter(call => call.method && call.method !== 'GET' && !call.url.endsWith('/api/auth/logout'));
  assert.equal(writes.length, 0, 'Roulette must never create spending, profiles or food logs');
  assert.ok(f.budgetRequests.every(call => new URL(call.url).pathname === '/api/food-purchases/weekly'));
}
function result(screen) { return screen.nodes().find(node => node.props.testID === 'roulette-result'); }

for (const [target, spent, expected] of [[6000, 1234, 4766], [30, 20, 10], [0, 0, 0], [100, 101, 0], [null, 1234, null]]) {
  test(`Remaining balance uses integer cents: ${target}, ${spent}`, () => {
    assert.equal(api.availableCents(summary('2026-11-23', target, spent)), expected);
  });
}
test('Price boundaries exclude unaffordable estimates and keep the no-purchase option', () => {
  assert.deepEqual(plain(api.eligibleTreats(api.TREAT_CATALOGUE, 150, null).map(t => t.id)), ['chocolate', 'yoghurt', 'save']);
  assert.deepEqual(plain(api.eligibleTreats(api.TREAT_CATALOGUE, 119, null).map(t => t.id)), ['save']);
  assert.deepEqual(plain(api.eligibleTreats(api.TREAT_CATALOGUE, 0, null).map(t => t.id)), ['save']);
  assert.equal(api.eligibleTreats(api.TREAT_CATALOGUE, null, null).length, 0);
  for (const invalid of [-1, NaN, 1.5]) assert.equal(api.eligibleTreats(api.TREAT_CATALOGUE, invalid, null).length, 0);
  const corrupt = [{ ...api.TREAT_CATALOGUE[0], priceCents: 0 }, { ...api.TREAT_CATALOGUE[0], calories: 0 }];
  assert.deepEqual(plain(api.eligibleTreats(corrupt, 1000, null).map(t => t.id)), ['save']);
});
test('Optional manual calories distinguish blank, zero, exact limits and invalid input', () => {
  assert.equal(api.calorieAllowance(''), null); assert.equal(api.calorieAllowance(' 120 '), 120);
  assert.equal(api.calorieAllowance('0'), 0);
  for (const invalid of ['-1', '1.5', '1e3', 'NaN', '10001']) assert.equal(api.calorieAllowance(invalid), 'invalid');
  assert.deepEqual(plain(api.eligibleTreats(api.TREAT_CATALOGUE, 1000, 120).map(t => t.id)), ['coffee', 'yoghurt', 'save']);
  assert.deepEqual(plain(api.eligibleTreats(api.TREAT_CATALOGUE, 1000, 0).map(t => t.id)), ['save']);
});
test('Random selection covers equal buckets, boundaries and an empty list deterministically', () => {
  const choices = api.eligibleTreats(api.TREAT_CATALOGUE, 1000, null);
  choices.forEach((choice, i) => {
    assert.equal(api.selectTreat(choices, () => (i + 0.5) / choices.length).id, choice.id);
    assert.equal(api.selectTreat(choices, () => i / choices.length).id, choice.id);
  });
  assert.equal(api.selectTreat(choices, () => 0).id, choices[0].id);
  assert.equal(api.selectTreat(choices, () => 1 - Number.EPSILON).id, 'save');
  assert.equal(api.selectTreat([], () => { throw new Error('Should not draw'); }), null);
  for (const invalid of [1, -0.1, NaN]) assert.throws(() => api.selectTreat(choices, () => invalid));
});
test('Every winning segment lands centred at the fixed top pointer', () => {
  for (let count = 1; count <= 6; count++) for (let index = 0; index < count; index++) {
    const angle = api.stopAngle(index, count);
    assert.ok(angle >= 1800); assert.ok(Math.abs((angle + index * 360 / count) % 360) < 0.00001);
  }
});
test('Protected route waits for authentication and budget without inventing a balance', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved()); const pending = deferred();
  f.handleBudgetRequest = () => pending.promise;
  const screen = f.screen('treat-roulette');
  assert.doesNotMatch(screen.text(), /Spin Your Savings|Remaining this week/);
  screen.focus(); await settle();
  assert.match(screen.text(), /Checking your weekly budget/); assert.doesNotMatch(screen.text(), /EUR|\u20ac|roulette-result/);
  const week = new URL(f.budgetRequests[0].url).searchParams.get('week');
  pending.resolve(response(200, summary(week))); await settle();
  assert.match(screen.text(), /\u20ac47.66/); assert.match(screen.text(), /not money permanently saved/); noWrites(f); screen.blur();
});
test('Food Budget exposes the new route without modifying its week', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved()); server(f);
  const screen = await f.restore('budget', undefined, { week: '2026-11-16' }); await settle();
  screen.button('Spin Your Savings').onPress();
  assert.equal(screen.routes.at(-1), '/treat-roulette'); assert.equal(screen.params().week, '2026-11-16'); screen.blur();
});

for (const width of [320, 390, 1440]) test(`Budget has one labelled Spin shortcut before data loads at ${width}px`, async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved());
  f.viewport.width = width;
  f.handleBudgetRequest = (url, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('Cancelled')));
  });
  const screen = await f.restore('budget', undefined, { week: '2026-11-16' }); await settle();
  assert.match(screen.text(), /Loading purchases and weekly budget/);
  const shortcuts = screen.buttons().filter(button => button.title === 'Spin Your Savings');
  assert.equal(shortcuts.length, 1);
  assert.equal(shortcuts[0].icon, 'gift-outline');
  assert.equal(shortcuts[0].variant ?? 'primary', 'primary');
  shortcuts[0].onPress();
  assert.equal(screen.routes.at(-1), '/treat-roulette');
  assert.equal(screen.params().week, '2026-11-16');
  assert.equal(f.allRequests.filter(call => call.method && call.method !== 'GET').length, 0);
  screen.blur();
});
for (const target of [null, 0, 1000]) test(`Unset, zero or exhausted budgets offer a savings alternative: ${target}`, async () => {
  const { f, screen } = await setup({ target, spent: 1000 });
  assert.equal(screen.button('Spin').disabled, true);
  assert.match(screen.text(), target === null ? /Set a weekly budget first/ : /No room in this week's budget/);
  screen.button('Keep the money').onPress(); await settle();
  assert.ok(result(screen)); assert.match(screen.text(), /no money is moved or recorded as permanent savings/); noWrites(f); screen.blur();
});
test('Only affordable options are displayed and calories are explicitly manual', async () => {
  const { f, screen } = await setup({ target: 250, spent: 0 });
  assert.doesNotMatch(screen.text(), /Coffee/); assert.match(screen.text(), /Protein pudding|Small ice cream/);
  assert.match(screen.text(), /No calorie filter/);
  screen.field('Remaining calories (kcal, optional)').onChangeText('120'); await settle();
  assert.doesNotMatch(screen.text(), /Protein pudding|Small ice cream|Chocolate bar/); assert.match(screen.text(), /Yoghurt/);
  assert.match(screen.text(), /user-provided|manual allowance/); assert.equal(f.profileRequests.length, 0); noWrites(f); screen.blur();
});
test('Edits affect recommendations; invalid/zero values disable spins and reset restores defaults', async () => {
  const { f, screen } = await setup({ target: 150, spent: 0 });
  screen.button('Customise your wheel').onPress(); await settle();
  screen.field('Coffee estimated price (EUR)').onChangeText('1,50'); await settle();
  screen.field('Coffee estimated calories (kcal)').onChangeText('90'); await settle();
  screen.field('Remaining calories (kcal, optional)').onChangeText('100'); await settle();
  assert.equal(screen.button('Spin').disabled, false);
  screen.button('Customise your wheel').onPress(); await settle(); assert.match(screen.text(), /Coffee/); assert.doesNotMatch(screen.text(), /Yoghurt/);
  screen.button('Customise your wheel').onPress(); await settle();
  screen.field('Coffee estimated price (EUR)').onChangeText('0'); await settle(); assert.equal(screen.button('Spin').disabled, true);
  screen.field('Coffee estimated price (EUR)').onChangeText('1.501'); await settle(); assert.equal(screen.button('Spin').disabled, true);
  screen.button('Reset example estimates').onPress(); await settle();
  assert.equal(screen.field('Coffee estimated price (EUR)').value, '3.00');
  screen.field('Remaining calories (kcal, optional)').onChangeText('bad'); await settle(); assert.equal(screen.button('Spin').disabled, true);
  screen.field('Remaining calories (kcal, optional)').onChangeText('0'); await settle();
  screen.button('Customise your wheel').onPress(); await settle(); assert.match(screen.text(), /No food estimates fit/); noWrites(f); screen.blur();
});
test('A spin refreshes the balance, suggests an estimate and never writes purchases or food logs', async () => {
  const { f, screen, store } = await setup();
  store.target = 150; store.spent = 0;
  await screen.button('Spin').onPress(); await settle();
  assert.ok(result(screen)); assert.match(screen.text(), /Chocolate bar/); assert.match(screen.text(), /220 kcal/);
  assert.match(screen.text(), /current balance is unchanged/); assert.match(screen.text(), /actual purchase/);
  assert.equal(f.budgetRequests.length, 2); assert.equal(f.animations.length, 0);
  await screen.button('Spin again').onPress(); await settle(); assert.equal(f.budgetRequests.length, 3);
  screen.button('Open Food Budget to log a purchase').onPress(); assert.equal(screen.routes.at(-1), '/budget'); noWrites(f); screen.blur();
});
test('Spins do not use a stale balance after spending or budget removal elsewhere', async () => {
  for (const target of [0, null]) {
    const { f, screen, store } = await setup(); store.target = target;
    await screen.button('Spin').onPress(); await settle();
    assert.equal(result(screen), undefined); assert.equal(screen.button('Spin').disabled, true); noWrites(f); screen.blur();
  }
});
test('Keep the money is deliberate and leaves the balance untouched without a request', async () => {
  const { f, screen } = await setup(); const before = f.budgetRequests.length;
  screen.button('Keep the money').onPress(); await settle();
  assert.equal(f.budgetRequests.length, before); assert.match(screen.text(), /Save your money/);
  assert.match(screen.text(), /\u20ac47.66/); noWrites(f); screen.blur();
});
for (const platform of ['web', 'ios', 'android']) test(`${platform} has responsive geometry, accessible results and correct animation driver`, async () => {
  for (const width of [320, 390, 1100]) {
    const { f, screen } = await setup({ platform, width, reduced: false });
    const graphic = screen.nodes().find(n => n.props.testID === 'treat-wheel');
    assert.ok(graphic.props['aria-hidden']); assert.equal(graphic.props.importantForAccessibility, 'no-hide-descendants');
    const size = graphic.props.style.at(-1).width; assert.ok(size + 14 <= width - 60);
    assert.ok(screen.nodes().some(n => n.props.testID === (width < 900 ? 'roulette-stacked' : 'roulette-columns')));
    const button = screen.button('Spin'); button.onPress(); button.onPress(); await settle();
    assert.equal(f.budgetRequests.length, 2); assert.equal(f.animations.length, 1);
    assert.equal(f.animations[0].config.useNativeDriver, platform !== 'web'); assert.equal(result(screen), undefined);
    assert.equal(screen.button('Spinning...').disabled, true);
    f.animations[0].finish(); await settle(); assert.ok(result(screen));
    assert.ok(screen.nodes().some(n => n.props.accessibilityLiveRegion === 'polite'));
    if (platform !== 'web') assert.match(f.announcements[0], /100 kilocalories/);
    noWrites(f); screen.blur();
  }
});
test('Reduced motion and the explicit instant-result setting skip animation', async () => {
  const { f, screen } = await setup({ reduced: false });
  screen.button('Use instant results').onPress(); await settle();
  await screen.button('Spin').onPress(); await settle(); assert.ok(result(screen)); assert.equal(f.animations.length, 0);
  screen.button('Enable wheel animation').onPress(); await settle();
  screen.button('Spin').onPress(); await settle(); assert.equal(f.animations.length, 1);
  f.reducedMotion = true; f.motionChanged(true); await settle();
  f.animations[0].finish(); await settle(); assert.equal(result(screen), undefined);
  assert.match(screen.text(), /Reduced motion is on/); screen.blur();
});
test('Loading/API failures keep the wheel visible, release controls and offer retry', async () => {
  const { f, screen, store } = await setup();
  f.handleBudgetRequest = async () => response(500, { error: 'Temporary outage' });
  await screen.button('Spin').onPress(); await settle();
  assert.match(screen.text(), /Temporary outage/); assert.equal(result(screen), undefined);
  assert.ok(screen.nodes().some(node => node.props.testID === 'treat-wheel'));
  assert.equal(screen.button('Retry loading balance').disabled, false);
  f.handleBudgetRequest = store.handler; screen.button('Retry loading balance').onPress(); await settle();
  assert.equal(screen.button('Spin').disabled, false); noWrites(f); screen.blur();
});
test('A malformed server balance fails validation instead of offering fabricated money', async () => {
  const { f, screen } = await setup();
  f.handleBudgetRequest = async url => response(200, { ...summary(new URL(url).searchParams.get('week')), remaining_budget_cents: 999999 });
  screen.button('Refresh balance').onPress(); await settle();
  assert.match(screen.text(), /Invalid weekly budget response/); assert.equal(result(screen), undefined); noWrites(f); screen.blur();
});
test('A timed out budget request can be retried', async () => {
  const { f, screen, store } = await setup();
  f.handleBudgetRequest = (url, options) => new Promise((resolve, reject) => options.signal.addEventListener('abort', () => reject(new Error('Timed out'))));
  screen.button('Spin').onPress(); await settle(); await f.advance(10000); await settle();
  assert.match(screen.text(), /Unable to reach/); assert.equal(screen.button('Retry loading balance').disabled, false);
  f.handleBudgetRequest = store.handler; screen.button('Retry loading balance').onPress(); await settle();
  assert.equal(screen.button('Spin').disabled, false); screen.blur();
});
test('Logout clears the result; expiry cancels animation and ignores late completion', async () => {
  const { f, screen } = await setup();
  await screen.button('Spin').onPress(); await settle(); assert.ok(result(screen));
  f.handleRequest = async url => url.endsWith('/logout') ? response(204) : response(200, { user: f.user });
  await screen.button('Log out').onPress(); await settle();
  assert.equal(f.raw, null); assert.equal(screen.routes.at(-1), '/'); assert.doesNotMatch(screen.text(), /Spin Your Savings|Chocolate bar|Coffee/);
  const next = await setup({ reduced: false });
  next.screen.button('Spin').onPress(); await settle();
  await next.f.advance(61000); next.f.animations[0].finish(); await settle();
  assert.equal(result(next.screen), undefined); assert.equal(next.screen.routes.at(-1), '/login');
});
test('Account replacement hides pending data and isolates manual allowance, estimates and results', async () => {
  const { f, screen, store } = await setup();
  screen.field('Remaining calories (kcal, optional)').onChangeText('123');
  screen.button('Customise your wheel').onPress(); await settle(); screen.field('Coffee estimated price (EUR)').onChangeText('0.50'); await settle();
  const pending = deferred(); f.handleBudgetRequest = () => pending.promise;
  screen.button('Spin').onPress(); await settle(); const old = f.budgetRequests.at(-1);
  f.user = { id: 'another-user', email: 'another@example.com' };
  await f.api.saveSession({ ...f.saved(), access_token: 'another-token' });
  store.target = 100; store.spent = 0; f.handleBudgetRequest = store.handler;
  screen.appState('active'); await settle();
  assert.equal(old.signal.aborted, true); assert.equal(screen.field('Remaining calories (kcal, optional)').value, '');
  assert.equal(result(screen), undefined);
  screen.button('Customise your wheel').onPress(); await settle(); assert.equal(screen.field('Coffee estimated price (EUR)').value, '3.00');
  pending.resolve(response(200, summary(new URL(old.url).searchParams.get('week'), 999900))); await settle();
  assert.doesNotMatch(screen.text(), /9,999|123 kcal/); assert.match(screen.text(), /\u20ac1.00/); noWrites(f); screen.blur();
});
test('Data-service 401 uses shared session verification and bounds repeated retries', async () => {
  const { f, screen } = await setup(); const before = f.requests.length;
  f.handleBudgetRequest = async () => response(401);
  screen.button('Spin').onPress(); await settle(); await settle();
  assert.ok(f.requests.length > before); assert.ok(f.requests.length <= before + 2);
  assert.equal(f.raw !== null, true); assert.match(screen.text(), /verified again/); screen.blur();
});
test('Local midnight refreshes the week and resets the manual daily allowance', async () => {
  const { f, screen } = await setup();
  screen.field('Remaining calories (kcal, optional)').onChangeText('321'); await settle();
  const before = f.budgetRequests.length, now = new Date(f.now);
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  // Keep this synthetic login valid across midnight.
  f.now = midnight - 1000;
  await f.api.saveSession({ ...f.saved(), expires_at: midnight / 1000 + 3600 });
  screen.appState('active'); await settle();
  screen.field('Remaining calories (kcal, optional)').onChangeText('321'); await settle();
  await f.advance(1100); await settle();
  assert.equal(screen.field('Remaining calories (kcal, optional)').value, '');
  assert.ok(f.budgetRequests.length > before); screen.blur();
});


test('Customise your wheel starts collapsed, exposes its state and preserves estimate edits when toggled', async () => {
  const { f, screen } = await setup();
  const hasEditor = () => screen.nodes().some(n => n.props.testID === 'roulette-customisation');
  assert.equal(hasEditor(), false);
  assert.equal(screen.button('Customise your wheel').accessibilityState.expanded, false);
  assert.equal(screen.button('Customise your wheel')['aria-expanded'], false);
  screen.button('Customise your wheel').onPress(); await settle();
  assert.equal(hasEditor(), true);
  assert.equal(screen.button('Customise your wheel').accessibilityState.expanded, true);
  assert.equal(screen.button('Customise your wheel')['aria-expanded'], true);
  screen.field('Coffee estimated price (EUR)').onChangeText('2.75'); await settle();
  screen.button('Customise your wheel').onPress(); await settle(); assert.equal(hasEditor(), false);
  screen.button('Customise your wheel').onPress(); await settle();
  assert.equal(screen.field('Coffee estimated price (EUR)').value, '2.75');
  noWrites(f); screen.blur();
});
for (const platform of ['web', 'ios', 'android']) test(`${platform}: the completed spin highlights one winner and reveals its readable result`, async () => {
  const { f, screen } = await setup({ platform, reduced: false }); f.random = 0.4;
  screen.button('Spin').onPress(); await settle();
  const winners = () => screen.nodes().filter(n => n.props.testID?.startsWith('wheel-winner-'));
  assert.equal(winners().length, 0); assert.equal(result(screen), undefined);
  f.animations[0].finish(); await settle();
  assert.equal(winners().length, 1); assert.equal(winners()[0].props.testID, 'wheel-winner-ice-cream');
  assert.match(screen.text(), /Small ice cream/);
  assert.equal(f.animations.length, 2);
  const reveal = f.animations[1];
  assert.ok(reveal.config.duration <= 350); assert.equal(reveal.config.useNativeDriver, platform !== 'web');
  assert.equal(reveal.value.value, 0);
  reveal.finish(); await settle(); assert.equal(reveal.value.value, 1);
  assert.ok(screen.nodes().some(n => n.props.accessibilityLiveRegion === 'polite'));
  noWrites(f); screen.blur();
});
test('Reduced motion shows the winning segment and readable result without spin or reveal animation', async () => {
  const { f, screen } = await setup(); f.random = 0.99;
  await screen.button('Spin').onPress(); await settle();
  assert.equal(f.animations.length, 0); assert.ok(result(screen));
  assert.ok(screen.nodes().some(n => n.props.testID === 'wheel-winner-save'));
  screen.button('Keep the money').onPress(); await settle();
  assert.equal(f.animations.length, 0); noWrites(f); screen.blur();
});
test('Logout during the result reveal hides private values and ignores a late animation completion', async () => {
  const { f, screen } = await setup({ reduced: false });
  screen.button('Spin').onPress(); await settle(); f.animations[0].finish(); await settle();
  const reveal = f.animations[1]; assert.ok(result(screen));
  f.handleRequest = async url => url.endsWith('/logout') ? response(204) : response(200, { user: f.user });
  await screen.button('Log out').onPress(); await settle(); reveal.finish(); await settle();
  assert.equal(result(screen), undefined); assert.equal(f.raw, null);
  assert.doesNotMatch(screen.text(), /Spin Your Savings|Coffee|47.66/); noWrites(f);
});


// Compare the component's type, key and tree position (React's identity), plus
// the retained Animated.Value. Browser checks additionally assert DOM identity.
function wheelElement(screen) {
  function visit(tree, position = []) {
    if (Array.isArray(tree)) {
      for (let i = 0; i < tree.length; i++) { const found = visit(tree[i], [...position, i]); if (found) return found; }
    } else if (tree && typeof tree === 'object') {
      if (tree.type?.name === 'TreatWheel') return { element: tree, position };
      return visit(tree.props?.children, [...position, 'children']);
    }
    return null;
  }
  return visit(screen.render());
}
function assertSameWheel(screen, previous) {
  const next = wheelElement(screen); assert.ok(next, 'The wheel must stay in the rendered tree');
  assert.equal(next.element.type, previous.element.type); assert.equal(next.element.key, previous.element.key);
  assert.deepEqual(next.position, previous.position);
  assert.equal(next.element.props.rotation, previous.element.props.rotation);
  return next;
}
for (const platform of ['web', 'ios', 'android']) test(`${platform}: pending balance checks retain the wheel/cards and block duplicate spins until verified`, async () => {
  const { f, screen, store } = await setup({ platform, reduced: false });
  const before = wheelElement(screen), pending = deferred(), calls = f.budgetRequests.length;
  f.handleBudgetRequest = () => pending.promise;
  const spin = screen.button('Spin'); spin.onPress(); spin.onPress(); await settle();
  assertSameWheel(screen, before);
  assert.match(screen.text(), /\u20ac60.00/); assert.match(screen.text(), /\u20ac12.34/); assert.match(screen.text(), /\u20ac47.66/);
  assert.equal(screen.button('Checking balance...').disabled, true);
  assert.equal(f.budgetRequests.length, calls + 1); assert.equal(f.animations.length, 0);
  screen.button('Checking balance...').onPress(); await settle(); assert.equal(f.budgetRequests.length, calls + 1);
  const url = f.budgetRequests.at(-1).url;
  store.target = 150; store.spent = 0;
  pending.resolve(await store.handler(url)); await settle();
  assertSameWheel(screen, before); assert.equal(f.animations.length, 1);
  assert.equal(screen.button('Spinning...').disabled, true);
  f.animations[0].finish(); await settle();
  assert.match(screen.text(), /Chocolate bar/); assert.doesNotMatch(screen.text(), /Coffee/);
  noWrites(f); screen.blur();
});
test('A failed pre-spin check preserves the previous result and wheel, never spins stale data, and recovers with fresh eligibility', async () => {
  const { f, screen, store } = await setup();
  await screen.button('Spin').onPress(); await settle();
  const before = wheelElement(screen); assert.equal(before.element.props.selectedId, 'coffee');
  const pending = deferred(); f.handleBudgetRequest = () => pending.promise; f.random = 0.99;
  screen.button('Spin again').onPress(); await settle();
  assert.equal(assertSameWheel(screen, before).element.props.selectedId, 'coffee'); assert.ok(result(screen));
  assert.match(screen.text(), /\u20ac47.66/); assert.equal(f.animations.length, 0);
  pending.resolve(response(500, { error: 'Temporary outage' })); await settle();
  assert.equal(assertSameWheel(screen, before).element.props.selectedId, 'coffee'); assert.ok(result(screen));
  assert.match(screen.text(), /Temporary outage|last checked balance/);
  assert.equal(screen.button('Spin again').disabled, false); assert.equal(f.animations.length, 0);
  store.target = 150; store.spent = 0; f.handleBudgetRequest = store.handler;
  screen.button('Retry loading balance').onPress(); await settle();
  assertSameWheel(screen, before); assert.equal(result(screen), undefined, 'A newly unaffordable old suggestion must be cleared');
  f.random = 0; await screen.button('Spin').onPress(); await settle();
  assert.match(screen.text(), /Chocolate bar/); assert.doesNotMatch(screen.text(), /Coffee|Temporary outage/);
  noWrites(f); screen.blur();
});
test('Manual balance refresh retains the current selection while pending and after an unchanged balance', async () => {
  const { f, screen, store } = await setup();
  await screen.button('Spin').onPress(); await settle();
  const before = wheelElement(screen), pending = deferred(); f.handleBudgetRequest = () => pending.promise;
  screen.button('Refresh balance').onPress(); await settle();
  assert.equal(assertSameWheel(screen, before).element.props.selectedId, 'coffee'); assert.ok(result(screen));
  assert.equal(screen.button('Spin again').disabled, true);
  pending.resolve(await store.handler(f.budgetRequests.at(-1).url)); await settle();
  assert.equal(assertSameWheel(screen, before).element.props.selectedId, 'coffee'); assert.ok(result(screen));
  assert.equal(screen.button('Spin again').disabled, false);
  store.target = 150; store.spent = 0; f.handleBudgetRequest = store.handler;
  const calls = f.budgetRequests.length, refresh = screen.button('Refresh balance');
  refresh.onPress(); refresh.onPress(); await settle();
  assert.equal(f.budgetRequests.length, calls + 1);
  assertSameWheel(screen, before); assert.equal(result(screen), undefined);
  noWrites(f); screen.blur();
});
test('Retained budget data is hidden while a replacement account loads', async () => {
  const { f, screen } = await setup();
  f.handleBudgetRequest = async () => response(500, { error: 'Temporary outage' });
  screen.button('Spin').onPress(); await settle();
  assert.ok(wheelElement(screen)); assert.match(screen.text(), /\u20ac47.66/);
  const pending = deferred(); f.handleBudgetRequest = () => pending.promise;
  f.user = { id: 'another-user', email: 'another@example.com' };
  await f.api.saveSession({ ...f.saved(), access_token: 'replacement-token' });
  screen.appState('active'); await settle();
  assert.equal(wheelElement(screen), null); assert.doesNotMatch(screen.text(), /47.66|12.34|Temporary outage/);
  assert.match(screen.text(), /Checking your weekly budget/);
  const week = new URL(f.budgetRequests.at(-1).url).searchParams.get('week');
  pending.resolve(response(200, summary(week, 500, 50))); await settle();
  assert.ok(wheelElement(screen)); assert.match(screen.text(), /\u20ac4.50/); noWrites(f); screen.blur();
});
