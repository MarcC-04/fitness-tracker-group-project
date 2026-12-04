const { test, assert, fixture, response, deferred, flush, createRouter } = require('./helpers/frontend.cjs');
const uuid = value => '10000000-0000-0000-0000-' + String(value).padStart(12, '0');
const week = '2026-11-16';
const clone = value => JSON.parse(JSON.stringify(value));
const writes = f => f.budgetRequests.filter(call => call.method !== 'GET');
const profileWrites = f => f.profileRequests.filter(call => call.method === 'PUT');
const hasButton = (screen, title) => screen.buttons().some(button => button.title === title);
const settle = async () => { await flush(); await flush(); };

function server(f, initial = [], budget = 60) {
  const rows = new Map(initial.map(item => [item.id, { user_id: f.user.id, ...clone(item) }]));
  const budgets = new Map([[f.user.id, budget]]);
  let next = 100;
  const store = { rows, budgets, pageCap: 100 };
  const publicRow = ({ user_id, ...row }) => row;
  const handler = async (url, options) => {
    const parsed = new URL(url), parts = parsed.pathname.split('/').filter(Boolean);
    const userId = f.user.id;
    const start = f.budgetApi.weekOf(parsed.searchParams.get('week'));
    const end = f.budgetApi.shiftDate(start, 6);
    const selected = [...rows.values()].filter(row => row.user_id === userId && row.purchased_on >= start && row.purchased_on <= end)
      .sort((a, b) => b.purchased_on.localeCompare(a.purchased_on) || b.id.localeCompare(a.id));
    if (options.method === 'GET') {
      if (parts[2] === 'weekly') {
        const spent = selected.reduce((sum, row) => sum + row.amount_cents, 0);
        const target = budgets.get(userId) ?? null;
        const cents = target === null ? null : Math.round(target * 100);
        return response(200, { week_start: start, week_end: end, weekly_budget_cents: cents, total_spent_cents: spent,
          remaining_budget_cents: cents === null ? null : cents - spent, over_budget: cents === null ? null : spent > cents });
      }
      const offset = Number(parsed.searchParams.get('offset') || 0);
      const limit = Number(parsed.searchParams.get('limit') || 50);
      return response(200, { purchases: clone(selected.slice(offset, offset + Math.min(limit, store.pageCap)).map(publicRow)), limit, offset, week_start: start, week_end: end });
    }
    const values = options.body ? JSON.parse(options.body) : {};
    if (options.method === 'POST') {
      const saved = { id: uuid(next++), user_id: userId, ...values };
      rows.set(saved.id, saved);
      return response(201, { purchase: clone(publicRow(saved)) });
    }
    const row = rows.get(parts[2]);
    if (!row || row.user_id !== userId) return response(404, { error: 'Food purchase not found.' });
    if (options.method === 'PATCH') Object.assign(row, values);
    if (options.method === 'DELETE') rows.delete(row.id);
    return response(200, { purchase: clone(publicRow(row)) });
  };
  f.handleBudgetRequest = handler;
  f.profile = { ...f.profile, display_name: 'Alex', weekly_food_budget: budget };
  f.handleProfileRequest = async (url, options) => {
    const body = JSON.parse(options.body);
    budgets.set(f.user.id, body.weekly_food_budget);
    f.profile = { ...f.profile, ...body };
    return response(200, { profile: { ...f.profile, id: f.user.id } });
  };
  store.handler = handler;
  return store;
}
function purchase(number = 1, changes = {}) {
  return { id: uuid(number), description: 'Groceries', amount_cents: 1234, purchased_on: '2026-11-20', ...changes };
}
async function setup(initial = [], budget = 60, platform = 'web', viewport) {
  const f = fixture(platform); f.raw = JSON.stringify(f.saved());
  if (viewport) f.viewport = viewport;
  const store = server(f, initial, budget);
  const screen = await f.restore('budget', undefined, { week });
  await settle();
  return { f, screen, store };
}
function fill(screen, changes = {}) {
  const values = { Description: 'Lunch', 'Amount (€)': '12.34', 'Purchase date (YYYY-MM-DD)': '2026-11-20', ...changes };
  for (const [label, value] of Object.entries(values)) screen.field(label).onChangeText(value);
}
function utilities() { const f = fixture(); f.screen('budget'); return f.budgetApi; }

test('Euro conversion uses exact integer cents and accepts mobile decimal separators', () => {
  const { euroToCents } = utilities();
  for (const [input, expected] of [['0', 0], ['0.10', 10], ['0.20', 20], ['12.34', 1234], ['12,34', 1234], ['.50', 50], [',50', 50], [' 01.05 ', 105], ['12.', 1200], ['21474836.47', 2147483647]]) {
    assert.equal(euroToCents(input), expected, input);
  }
  assert.equal(euroToCents('0.10') + euroToCents('0.20'), 30);
  for (const input of ['', ' ', '-1', '1.005', '1e2', '1,234', '1,234.56', '€10', 'Infinity', 'NaN', '21474836.48']) assert.equal(euroToCents(input), null, input);
  assert.equal(euroToCents('100000.01', 10000000), null);
});

test('Euro formatting and editable values preserve cents and negative balances', () => {
  const { euros, centsInput } = utilities();
  assert.equal(euros(0), '€0.00'); assert.equal(euros(1), '€0.01');
  assert.equal(euros(123456), '€1,234.56'); assert.equal(euros(-501), '-€5.01');
  assert.equal(centsInput(10), '0.10'); assert.equal(centsInput(1234), '12.34');
});

test('Date-only helpers handle Monday/Sunday, leap days, year boundaries and local today', () => {
  const { weekOf, shiftDate, displayDate, isDateOnly, localToday } = utilities();
  assert.equal(weekOf('2026-11-22'), week); assert.equal(weekOf(week), week);
  assert.equal(weekOf('2027-01-01'), '2026-12-28');
  assert.equal(weekOf('2026-03-29'), '2026-03-23');
  assert.equal(shiftDate('2024-02-28', 1), '2024-02-29');
  assert.equal(displayDate('2026-11-20'), '20 Nov 2026');
  for (const value of ['2026-02-29', '2026-02-30', '2026-1-01', '0000-01-01', '2026-11-20T00:00:00Z']) assert.equal(isDateOnly(value), false, value);
  assert.equal(weekOf('9999-12-31'), null);
  assert.equal(localToday({ getFullYear: () => 2026, getMonth: () => 10, getDate: () => 22 }), '2026-11-22');
});

test('Budget usage clamps progress without concealing overspending or inventing an unset budget', () => {
  const { budgetUsage } = utilities();
  assert.deepEqual(JSON.parse(JSON.stringify(budgetUsage({ weekly_budget_cents: 100, total_spent_cents: 125 }))), { percent: 125, fill: 100 });
  assert.equal(budgetUsage({ weekly_budget_cents: null, total_spent_cents: 25 }).percent, null);
  assert.equal(budgetUsage({ weekly_budget_cents: 0, total_spent_cents: 25 }).fill, 100);
  assert.equal(budgetUsage({ weekly_budget_cents: 0, total_spent_cents: 0 }).fill, 0);
});

test('Budget waits for verified authentication before requesting financial data', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved()); server(f);
  const gate = deferred(); f.handleRequest = () => gate.promise;
  const screen = f.screen('budget', undefined, { week }); screen.focus(); await flush();
  assert.equal(f.budgetRequests.length, 0); assert.doesNotMatch(screen.text(), /€60/);
  gate.resolve(response(200, { user: f.user })); await settle();
  assert.match(screen.text(), /€60.00/);
  assert.ok(f.budgetRequests.every(call => call.headers.Authorization === 'Bearer synthetic-token'));
  screen.blur();
});

test('Loads the real weekly summary and ordered purchases without estimated food costs', async () => {
  const { f, screen } = await setup([purchase(1), purchase(2, { description: 'Coffee', amount_cents: 300, purchased_on: '2026-11-21' })]);
  assert.match(screen.text(), /€15.34/); assert.match(screen.text(), /€44.66/);
  assert.ok(screen.text().indexOf('Coffee') < screen.text().indexOf('Groceries'));
  assert.match(screen.text(), /16 Nov 2026\s+–\s+22 Nov 2026/);
  assert.match(screen.text(), /Your weekly target repeats every week/);
  assert.equal(f.profileRequests.length, 0);
  assert.ok(f.budgetRequests.some(call => call.url.endsWith('/weekly?week=' + week)));
  assert.equal(screen.nodes().find(node => node.props.accessibilityRole === 'progressbar').props.accessibilityValue.now, 26);
  screen.blur();
});

test('Loads every purchase page even when the provider returns fewer rows than requested', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved());
  const store = server(f, [purchase(1), purchase(2), purchase(3)]); store.pageCap = 1;
  const screen = await f.restore('budget', undefined, { week }); await settle();
  assert.match(screen.text(), /3\s+purchases/); assert.match(screen.text(), /€37.02/);
  assert.deepEqual(f.budgetRequests.filter(call => call.url.includes('&offset=')).map(call => new URL(call.url).searchParams.get('offset')), ['0', '1', '2', '3']);
  screen.blur();
});

test('Empty and unset budget states show real zero spending and offer budget setup', async () => {
  const { screen } = await setup([], null);
  assert.match(screen.text(), /A fresh page for the week/); assert.match(screen.text(), /Budget not set/);
  assert.match(screen.text(), /€0.00/); assert.equal(hasButton(screen, 'Set weekly budget'), true);
  assert.doesNotMatch(screen.text(), /Within budget/);
  screen.button('Set weekly budget').onPress();
  assert.equal(screen.field('Weekly budget (€)').value, '');
  screen.blur();
});

test('Over-budget and zero-budget displays remain explicit and accessible', async () => {
  const { screen } = await setup([purchase(1, { amount_cents: 6501 })]);
  assert.match(screen.text(), /Over budget by/); assert.match(screen.text(), /-€5.01/); assert.match(screen.text(), /108% used/);
  const progress = screen.nodes().find(node => node.props.accessibilityRole === 'progressbar');
  assert.equal(progress.props.accessibilityValue.now, 100);
  assert.match(progress.props.accessibilityValue.text, /€65.01 spent of €60.00/); screen.blur();
  const zero = await setup([purchase(1, { amount_cents: 1 })], 0);
  assert.match(zero.screen.text(), /Zero weekly budget/); assert.match(zero.screen.text(), /Over budget/); zero.screen.blur();
});

test('Adds a purchase with integer cents and refreshes history and totals after confirmation', async () => {
  const { f, screen, store } = await setup();
  fill(screen, { Description: '  Lunch  ', 'Amount (€)': '0,10' });
  await screen.button('Add purchase').onPress(); await settle();
  assert.deepEqual(JSON.parse(writes(f)[0].body), { description: 'Lunch', amount_cents: 10, purchased_on: '2026-11-20' });
  assert.equal(writes(f)[0].method, 'POST'); assert.equal(store.rows.size, 1);
  assert.match(screen.text(), /Purchase saved/); assert.match(screen.text(), /€59.90/);
  assert.equal(screen.field('Description').value, ''); screen.blur();
});

test('Does not announce success or clear inputs before the backend confirms the purchase', async () => {
  const { f, screen, store } = await setup(); const gate = deferred();
  f.handleBudgetRequest = (url, options) => options.method === 'POST' ? gate.promise : store.handler(url, options);
  fill(screen); screen.button('Add purchase').onPress(); await flush();
  assert.doesNotMatch(screen.text(), /Purchase saved/); assert.equal(screen.field('Description').value, 'Lunch');
  gate.resolve(response(201, { purchase: purchase(100, { description: 'Lunch' }) })); await settle();
  assert.match(screen.text(), /Purchase saved/); assert.equal(screen.field('Description').value, ''); screen.blur();
});

test('Edits a purchase with PATCH and preserves cent precision', async () => {
  const { f, screen, store } = await setup([purchase()]);
  screen.button('Edit').onPress(); assert.equal(screen.field('Amount (€)').value, '12.34');
  screen.field('Amount (€)').onChangeText('9.99');
  await screen.button('Save purchase changes').onPress(); await settle();
  assert.equal(writes(f)[0].method, 'PATCH'); assert.ok(writes(f)[0].url.endsWith('/' + uuid(1)));
  assert.equal(store.rows.get(uuid(1)).amount_cents, 999); assert.match(screen.text(), /€50.01/);
  assert.equal(hasButton(screen, 'Cancel editing'), false); screen.blur();
});

test('Deleting requires inline confirmation, can be cancelled and updates totals', async () => {
  const { f, screen, store } = await setup([purchase()]);
  screen.button('Delete').onPress(); assert.match(screen.text(), /Delete “\s*Groceries\s*”/);
  assert.equal(writes(f).length, 0);
  screen.button('Keep purchase').onPress(); assert.equal(hasButton(screen, 'Delete purchase'), false);
  screen.button('Delete').onPress(); await screen.button('Delete purchase').onPress(); await settle();
  assert.equal(writes(f)[0].method, 'DELETE'); assert.equal(writes(f)[0].body, undefined);
  assert.equal(store.rows.size, 0); assert.match(screen.text(), /Purchase deleted/); assert.match(screen.text(), /€60.00/);
  screen.blur();
});

test('Updates only weekly_food_budget through Profile and refreshes the selected summary', async () => {
  const { f, screen } = await setup([purchase()]);
  const before = clone(f.profile);
  screen.button('Edit weekly budget').onPress(); assert.equal(screen.field('Weekly budget (€)').value, '60.00');
  screen.field('Weekly budget (€)').onChangeText('10,50');
  await screen.button('Save weekly budget').onPress(); await settle();
  assert.deepEqual(JSON.parse(profileWrites(f)[0].body), { weekly_food_budget: 10.5 });
  assert.deepEqual(f.profile, { ...before, weekly_food_budget: 10.5 });
  assert.match(screen.text(), /Weekly budget saved/); assert.match(screen.text(), /-€1.84/);
  assert.equal(hasButton(screen, 'Save weekly budget'), false); screen.blur();
});

test('Budget form validates decimal precision, range and explicit zero', async () => {
  const { f, screen } = await setup([], null);
  screen.button('Set weekly budget').onPress();
  for (const input of ['', '-1', '1.005', '100000.01', '1e2']) {
    screen.field('Weekly budget (€)').onChangeText(input); screen.button('Save weekly budget').onPress();
    assert.equal(profileWrites(f).length, 0); assert.match(screen.field('Weekly budget (€)').error, /at most two decimal places/);
  }
  screen.field('Weekly budget (€)').onChangeText('0'); await screen.button('Save weekly budget').onPress(); await settle();
  assert.equal(JSON.parse(profileWrites(f)[0].body).weekly_food_budget, 0); assert.match(screen.text(), /Zero weekly budget/); screen.blur();
});

test('Switching weeks updates the URL, loads previous spending and supports next week', async () => {
  const { f, screen } = await setup([purchase(1), purchase(2, { description: 'Previous shop', purchased_on: '2026-11-15', amount_cents: 500 })]);
  screen.button('Previous week').onPress(); await settle();
  assert.equal(screen.params().week, '2026-11-09'); assert.match(screen.text(), /Previous shop/);
  assert.doesNotMatch(screen.text(), /Groceries/); assert.match(screen.text(), /€55.00/);
  assert.equal(screen.field('Purchase date (YYYY-MM-DD)').value, '2026-11-09');
  screen.button('Next week').onPress(); await settle(); assert.equal(screen.params().week, week);
  assert.match(screen.text(), /Groceries/); assert.doesNotMatch(screen.text(), /Previous shop/);
  assert.ok(f.budgetRequests.some(call => call.url.includes('week=2026-11-09'))); screen.blur();
});

test('Purchases moved to a different week leave the selected list and appear when that week is opened', async () => {
  const { screen } = await setup([purchase()]); screen.button('Edit').onPress();
  screen.field('Purchase date (YYYY-MM-DD)').onChangeText('2026-11-15');
  assert.match(screen.text(), /outside the selected week/);
  await screen.button('Save purchase changes').onPress(); await settle(); assert.match(screen.text(), /A fresh page/);
  screen.button('Previous week').onPress(); await settle(); assert.match(screen.text(), /Groceries/); screen.blur();
});

test('Client validation blocks malformed purchase fields without sending writes', async () => {
  const { f, screen } = await setup();
  for (const changes of [{ Description: ' ' }, { 'Amount (€)': '' }, { 'Amount (€)': '1.005' }, { 'Amount (€)': '-1' }, { 'Purchase date (YYYY-MM-DD)': '2026-02-30' }]) {
    fill(screen, changes); screen.button('Add purchase').onPress(); assert.equal(writes(f).length, 0);
  }
  assert.match(screen.field('Purchase date (YYYY-MM-DD)').error, /real date/); screen.blur();
});

for (const status of [400, 429, 500]) test(`Purchase HTTP ${status} preserves edits and allows deliberate retry`, async () => {
  const { f, screen, store } = await setup();
  f.handleBudgetRequest = (url, options) => options.method === 'POST' ? response(status, { error: 'Purchase could not be saved.' }) : store.handler(url, options);
  fill(screen); await screen.button('Add purchase').onPress(); await settle();
  assert.equal(screen.field('Description').value, 'Lunch'); assert.equal(screen.field('Amount (€)').value, '12.34');
  assert.match(screen.text(), /Purchase could not be saved/); assert.doesNotMatch(screen.text(), /Purchase saved/);
  f.handleBudgetRequest = store.handler; await screen.button('Add purchase').onPress(); await settle();
  assert.equal(store.rows.size, 1); assert.match(screen.text(), /Purchase saved/); screen.blur();
});

test('An ambiguous create reloads server data and warns before a possible duplicate retry', async () => {
  const { f, screen, store } = await setup();
  f.handleBudgetRequest = async (url, options) => {
    const result = await store.handler(url, options);
    if (options.method === 'POST') throw new Error('Response lost after commit');
    return result;
  };
  fill(screen); await screen.button('Add purchase').onPress(); await settle();
  assert.equal(store.rows.size, 1); assert.match(screen.text(), /Check purchases before adding again/);
  assert.equal(screen.field('Description').value, 'Lunch'); assert.equal(writes(f).length, 1);
  assert.match(screen.text(), /€47.66/); screen.blur();
});

test('A confirmed write with a failed refresh blocks further writes until a successful reload', async () => {
  const { f, screen, store } = await setup(); let committed = false;
  f.handleBudgetRequest = async (url, options) => {
    if (options.method === 'POST') { const result = await store.handler(url, options); committed = true; return result; }
    if (committed) return response(500, { error: 'Read outage' });
    return store.handler(url, options);
  };
  fill(screen); await screen.button('Add purchase').onPress(); await settle();
  assert.match(screen.text(), /Refresh to reload purchases and totals/); assert.equal(writes(f).length, 1);
  assert.equal(hasButton(screen, 'Add purchase'), false);
  f.handleBudgetRequest = store.handler; screen.button('Refresh budget').onPress(); await settle();
  assert.equal(screen.field('Description').value, ''); assert.match(screen.text(), /Lunch/);
  assert.equal(writes(f).length, 1); screen.blur();
});

test('Failed budget updates preserve the entered value and other Profile fields', async () => {
  const { f, screen } = await setup(); const before = clone(f.profile);
  f.handleProfileRequest = () => response(500, { error: 'Profile unavailable' });
  screen.button('Edit weekly budget').onPress(); screen.field('Weekly budget (€)').onChangeText('75.25');
  await screen.button('Save weekly budget').onPress(); await settle();
  assert.equal(screen.field('Weekly budget (€)').value, '75.25'); assert.deepEqual(f.profile, before);
  assert.doesNotMatch(screen.text(), /Weekly budget saved/); screen.blur();
});

for (const kind of ['create', 'edit', 'delete', 'budget']) test(`Repeated ${kind} presses send one mutation`, async () => {
  const { f, screen, store } = await setup([purchase()]); const gate = deferred();
  if (kind === 'budget') f.handleProfileRequest = () => gate.promise;
  else f.handleBudgetRequest = (url, options) => options.method !== 'GET' ? gate.promise : store.handler(url, options);
  let title;
  if (kind === 'create') { fill(screen); title = 'Add purchase'; }
  if (kind === 'edit') { screen.button('Edit').onPress(); title = 'Save purchase changes'; }
  if (kind === 'delete') { screen.button('Delete').onPress(); title = 'Delete purchase'; }
  if (kind === 'budget') { screen.button('Edit weekly budget').onPress(); title = 'Save weekly budget'; }
  const action = screen.button(title).onPress;
  action(); action(); await flush(); assert.equal(writes(f).length + profileWrites(f).length, 1);
  gate.resolve(kind === 'budget' ? response(200, { profile: { id: f.user.id, weekly_food_budget: 60 } }) : response(kind === 'create' ? 201 : 200, { purchase: purchase() }));
  await settle(); screen.blur();
});

for (const mode of ['network', '500', 'malformed']) test(`Initial ${mode} failure shows no invented totals and refresh recovers`, async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved()); const store = server(f);
  f.handleBudgetRequest = () => { if (mode === 'network') throw new Error('Offline'); return response(mode === '500' ? 500 : 200, { error: 'Unavailable' }); };
  const screen = await f.restore('budget', undefined, { week }); await settle();
  assert.doesNotMatch(screen.text(), /€60.00|A fresh page/); assert.equal(hasButton(screen, 'Add purchase'), false);
  f.handleBudgetRequest = store.handler; screen.button('Refresh budget').onPress(); await settle();
  assert.match(screen.text(), /€60.00/); screen.blur();
});

test('A missing edited purchase returns 404, keeps the draft and reloads totals', async () => {
  const { screen, store } = await setup([purchase()]); screen.button('Edit').onPress();
  screen.field('Description').onChangeText('My correction'); store.rows.clear();
  await screen.button('Save purchase changes').onPress(); await settle();
  assert.match(screen.text(), /Food purchase not found/); assert.equal(screen.field('Description').value, 'My correction');
  assert.match(screen.text(), /A fresh page/); screen.blur();
});

test('Repeated Budget 401 responses trigger bounded shared auth revalidation', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved()); server(f);
  f.handleBudgetRequest = () => response(401, { error: 'Invalid token' });
  const screen = await f.restore('budget', undefined, { week }); await settle();
  assert.equal(f.requests.filter(call => call.url.endsWith('/api/auth/me')).length, 2);
  assert.doesNotMatch(screen.text(), /€60.00/); assert.match(screen.text(), /verified again/); screen.blur();
});

test('Invalidated API authentication uses the existing logout/session clearing flow', async () => {
  const { f, screen } = await setup([purchase()]);
  f.handleBudgetRequest = () => response(401);
  f.handleRequest = () => response(401);
  screen.button('Refresh budget').onPress(); await settle();
  assert.equal(f.raw, null); assert.ok(screen.routes.includes('/login')); assert.doesNotMatch(screen.text(), /Groceries/); screen.blur();
});

test('Direct unauthenticated Budget entry never fetches purchases', async () => {
  const f = fixture(); const screen = await f.restore('budget', undefined, { week });
  assert.ok(screen.routes.includes('/login')); assert.equal(f.budgetRequests.length, 0); assert.doesNotMatch(screen.text(), /Food budget/); screen.blur();
});

for (const platform of ['web', 'ios', 'android']) test(`${platform} uses cross-platform layout, keyboards and inline deletion`, async () => {
  const { f, screen } = await setup([purchase()], 60, platform, { width: 320, height: 640, fontScale: 1 });
  assert.ok(screen.nodes().some(node => node.props.testID === 'budget-stacked'));
  assert.equal(screen.field('Amount (€)').keyboardType, 'decimal-pad');
  assert.equal(screen.field('Purchase date (YYYY-MM-DD)').keyboardType, 'numbers-and-punctuation');
  const root = screen.nodes().find(node => node.type === 'keyboard-avoiding');
  assert.equal(root.props.behavior, platform === 'ios' ? 'padding' : platform === 'android' ? 'height' : undefined);
  screen.button('Delete').onPress(); assert.equal(hasButton(screen, 'Keep purchase'), true);
  f.viewport = { width: 1200, height: 800, fontScale: 1 };
  assert.ok(screen.nodes().some(node => node.props.testID === 'budget-columns'));
  f.viewport.fontScale = 1.6; assert.ok(screen.nodes().some(node => node.props.testID === 'budget-stacked'));
  screen.blur();
});

test('Dashboard links to Budget, whose quiet Food Log shortcut opens the protected diary', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved()); server(f);
  const router = createRouter(['/dashboard']); const dashboard = await f.restore('dashboard', router);
  dashboard.button('Food Budget').onPress(); assert.deepEqual(router.stack, ['/dashboard', '/budget']); dashboard.blur();
  const screen = await f.restore('budget', router, { week }); await settle();
  assert.equal(screen.button('Food Log').variant, 'quiet');
  screen.button('Food Log').onPress();
  assert.deepEqual(router.stack, ['/dashboard', '/budget', '/food-log']);
  assert.ok(!screen.buttons().some(button => button.title === 'Dashboard'));
  assert.equal(f.budgetRequests.filter(call => call.method !== 'GET').length, 0);
  screen.blur();
});

test('Switching weeks ignores a delayed response for the previous selection', async () => {
  const { f, screen, store } = await setup([purchase()]); const gate = deferred();
  f.handleBudgetRequest = (url, options) => url.includes('week=2026-11-09') ? gate.promise : store.handler(url, options);
  screen.button('Previous week').onPress(); await flush(); screen.button('Next week').onPress(); await settle();
  gate.resolve(response(200, { error: 'Old selection' })); await settle();
  assert.match(screen.text(), /Groceries/); assert.doesNotMatch(screen.text(), /Old selection/); screen.blur();
});

for (const during of ['read', 'create', 'budget']) test(`Account switching ignores old ${during} responses and discards previous drafts`, async () => {
  const { f, screen, store } = await setup([purchase()]); const gate = deferred();
  if (during === 'read') {
    f.handleBudgetRequest = () => gate.promise; screen.button('Refresh budget').onPress();
  } else if (during === 'create') {
    f.handleBudgetRequest = (url, options) => options.method === 'POST' ? gate.promise : store.handler(url, options);
    fill(screen); screen.button('Add purchase').onPress();
  } else {
    f.handleProfileRequest = () => gate.promise; screen.button('Edit weekly budget').onPress();
    screen.field('Weekly budget (€)').onChangeText('999'); screen.button('Save weekly budget').onPress();
  }
  await flush();
  f.user = { id: 'second-user', email: 'second@example.com' };
  await f.api.saveSession({ ...f.saved(), access_token: 'second-token' });
  f.handleBudgetRequest = store.handler; screen.appState('active'); await settle();
  assert.doesNotMatch(screen.text(), /Groceries/); assert.equal(screen.field('Description').value, '');
  gate.resolve(response(200, during === 'budget' ? { profile: { id: 'verified-id', weekly_food_budget: 999 } } : { purchase: purchase() }));
  await settle(); assert.doesNotMatch(screen.text(), /Groceries|Purchase saved|Weekly budget saved/);
  assert.equal(hasButton(screen, 'Set weekly budget'), true); screen.blur();
});

test('Logout cancels pending financial data and Back/Forward re-entry stays protected', async () => {
  const { f, screen, store } = await setup([purchase()]); const gate = deferred();
  f.handleBudgetRequest = () => gate.promise; screen.button('Refresh budget').onPress(); await flush();
  f.handleRequest = url => url.endsWith('/logout') ? response(204) : response(401);
  await screen.button('Log out').onPress(); await settle();
  assert.equal(f.raw, null); assert.ok(screen.routes.includes('/'));
  gate.resolve(response(200, { purchases: [purchase()] })); await settle(); assert.doesNotMatch(screen.text(), /Groceries/);
  screen.blur(); f.handleBudgetRequest = store.handler;
  const returned = await f.restore('budget', undefined, { week }); assert.ok(returned.routes.includes('/login'));
  assert.doesNotMatch(returned.text(), /Groceries/); returned.blur();
});

test('Saved purchases and selected week survive a fresh screen instance', async () => {
  const { f, screen } = await setup(); fill(screen); await screen.button('Add purchase').onPress(); await settle(); screen.blur();
  const reopened = await f.restore('budget', undefined, { week }); await settle();
  assert.match(reopened.text(), /Lunch/); assert.match(reopened.text(), /€47.66/); reopened.blur();
});

test('Same-session foreground verification preserves unsaved purchase and budget inputs', async () => {
  const { screen } = await setup(); fill(screen, { Description: 'Unsaved lunch' });
  screen.button('Edit weekly budget').onPress(); screen.field('Weekly budget (€)').onChangeText('80.50');
  screen.appState('active'); await settle();
  assert.equal(screen.field('Description').value, 'Unsaved lunch'); assert.equal(screen.field('Weekly budget (€)').value, '80.50'); screen.blur();
});

for (const mode of ['corrupt', 'expired', 'invalid']) test(`Direct Budget entry rejects ${mode} saved sessions`, async () => {
  const f = fixture(); server(f);
  f.raw = mode === 'corrupt' ? '{bad' : JSON.stringify({ ...f.saved(), ...(mode === 'expired' ? { expires_at: f.now / 1000 } : {}) });
  if (mode === 'invalid') f.handleRequest = () => response(401);
  const screen = await f.restore('budget', undefined, { week }); await settle();
  assert.ok(screen.routes.includes('/login')); assert.equal(f.budgetRequests.length, 0);
  assert.doesNotMatch(screen.text(), /Groceries|Food budget/); screen.blur();
});

test('Expiry while a purchase read is pending hides data and rejects its late response', async () => {
  const { f, screen } = await setup([purchase()]); const gate = deferred();
  f.handleBudgetRequest = () => gate.promise; screen.button('Refresh budget').onPress(); await flush();
  await f.advance(60000); assert.ok(screen.routes.includes('/login'));
  gate.resolve(response(200, { purchases: [purchase()] })); await settle();
  assert.doesNotMatch(screen.text(), /Groceries|Food budget/); screen.blur();
});

test('A request timeout releases loading and refresh can recover', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved()); const store = server(f);
  f.handleBudgetRequest = (url, options) => new Promise((resolve, reject) => options.signal.addEventListener('abort', () => reject(new Error('Timed out'))));
  const screen = await f.restore('budget', undefined, { week }); await flush();
  await f.advance(10000); await settle(); assert.match(screen.text(), /Unable to reach/);
  assert.equal(screen.button('Refresh budget').disabled, false);
  f.handleBudgetRequest = store.handler; screen.button('Refresh budget').onPress(); await settle();
  assert.match(screen.text(), /A fresh page/); screen.blur();
});

test('Budget updates cannot accept another account profile in a response', async () => {
  const { f, screen } = await setup();
  f.handleProfileRequest = () => response(200, { profile: { id: 'other-user', weekly_food_budget: 999 } });
  screen.button('Edit weekly budget').onPress();
  screen.field('Weekly budget (€)').onChangeText('80.50');
  await screen.button('Save weekly budget').onPress(); await settle();
  assert.doesNotMatch(screen.text(), /Weekly budget saved|999.00/);
  assert.equal(screen.field('Weekly budget (€)').value, '80.50');
  assert.match(screen.text(), /Invalid saved budget response/); screen.blur();
});


test('Current week returns directly from past and future weeks with accurate headings and URL state', async () => {
  const { f, screen } = await setup();
  const current = f.budgetApi.weekOf(f.budgetApi.localToday());
  screen.setParams({ week: current }); await settle();
  assert.match(screen.text(), /CURRENT WEEK/); assert.equal(hasButton(screen, 'Current week'), false);
  screen.button('Previous week').onPress(); await settle();
  assert.match(screen.text(), /PREVIOUS WEEK/); assert.match(screen.text(), /Selected week purchases/);
  assert.equal(hasButton(screen, 'Current week'), true);
  screen.button('Previous week').onPress(); await settle(); assert.match(screen.text(), /PAST WEEK/);
  screen.button('Current week').onPress(); await settle();
  assert.equal(screen.params().week, current); assert.equal(hasButton(screen, 'Current week'), false);
  screen.button('Next week').onPress(); await settle(); assert.match(screen.text(), /FUTURE WEEK/);
  assert.doesNotMatch(screen.text(), /Left to spend this week|This week's purchases/);
  screen.button('Current week').onPress(); await settle();
  assert.equal(screen.params().week, current); assert.match(screen.text(), /CURRENT WEEK/);
  assert.ok(f.budgetRequests.some(call => call.url.includes('/weekly?week=' + current)));
  screen.blur();
});

test('Recurring target copy and budget changes apply consistently to previous weeks', async () => {
  const { f, screen } = await setup();
  assert.match(screen.text(), /target repeats every week/); assert.match(screen.text(), /not historical snapshots/);
  screen.button('Edit weekly budget').onPress(); screen.field('Weekly budget (\u20ac)').onChangeText('75');
  await screen.button('Save weekly budget').onPress(); await settle();
  screen.button('Previous week').onPress(); await settle();
  assert.match(screen.text(), /\u20ac75.00/); assert.match(screen.text(), /including past comparisons/);
  assert.deepEqual(JSON.parse(profileWrites(f)[0].body), { weekly_food_budget: 75 });
  assert.equal(profileWrites(f).length, 1); screen.blur();
});

test('390px overview keeps spending, target and balance once without secondary summary cards', async () => {
  const { screen } = await setup([purchase()], 60, 'web', { width: 390, height: 844, fontScale: 1 });
  assert.ok(screen.nodes().some(node => node.props.testID === 'budget-overview-compact'));
  assert.match(screen.text(), /Weekly budget/); assert.match(screen.text(), /Spent this week|Spent in selected week/);
  assert.match(screen.text(), /\u20ac12.34/); assert.equal((screen.text().match(/\u20ac47.66/g) || []).length, 1);
  assert.doesNotMatch(screen.text(), /Remaining budget/);
  assert.ok(screen.nodes().some(node => node.props.accessibilityRole === 'progressbar'));
  assert.equal(screen.field('Amount (\u20ac)').editable, true); screen.blur();
});

for (const target of [null, 0]) test(`Compact overview retains meaningful unset/zero target state: ${target}`, async () => {
  const { screen } = await setup([purchase()], target, 'web', { width: 390, height: 844, fontScale: 1 });
  assert.match(screen.text(), /\u20ac12.34/);
  if (target === null) {
    assert.match(screen.text(), /Budget not set/); assert.match(screen.text(), /Not set/);
    assert.doesNotMatch(screen.text(), /Within budget|Over budget by/);
  } else {
    assert.match(screen.text(), /Over budget by/); assert.match(screen.text(), /Zero weekly budget/);
  }
  screen.blur();
});

test('Untouched purchase dates follow past/future selections and current week uses local today', async () => {
  const { f, screen } = await setup();
  const today = f.budgetApi.localToday(), current = f.budgetApi.weekOf(today);
  screen.setParams({ week: current }); await settle();
  assert.equal(screen.field('Purchase date (YYYY-MM-DD)').value, today);
  screen.field('Description').onChangeText('Draft coffee');
  screen.button('Previous week').onPress(); await settle();
  assert.equal(screen.field('Purchase date (YYYY-MM-DD)').value, f.budgetApi.shiftDate(current, -7));
  assert.equal(screen.field('Description').value, 'Draft coffee');
  screen.button('Current week').onPress(); await settle();
  screen.button('Next week').onPress(); await settle();
  assert.equal(screen.field('Purchase date (YYYY-MM-DD)').value, f.budgetApi.shiftDate(current, 7));
  screen.button('Current week').onPress(); await settle();
  assert.equal(screen.field('Purchase date (YYYY-MM-DD)').value, today); screen.blur();
});

test('An explicitly entered date survives week changes, refresh and foreground verification', async () => {
  const { f, screen } = await setup();
  screen.field('Purchase date (YYYY-MM-DD)').onChangeText('2026-11-14');
  screen.button('Next week').onPress(); await settle();
  assert.equal(screen.field('Purchase date (YYYY-MM-DD)').value, '2026-11-14');
  assert.match(screen.text(), /outside the selected week/);
  screen.button('Refresh budget').onPress(); await settle(); screen.appState('active'); await settle();
  assert.equal(screen.field('Purchase date (YYYY-MM-DD)').value, '2026-11-14');
  screen.field('Description').onChangeText('Backdated lunch'); screen.field('Amount (\u20ac)').onChangeText('3.50');
  await screen.button('Add purchase').onPress(); await settle();
  assert.equal(JSON.parse(writes(f)[0].body).purchased_on, '2026-11-14'); screen.blur();
});

test('An explicit date draft is still cleared for a replacement login', async () => {
  const { f, screen } = await setup();
  screen.field('Purchase date (YYYY-MM-DD)').onChangeText('2026-11-14');
  f.user = { id: 'another-user', email: 'another@example.com' };
  await f.api.saveSession({ ...f.saved(), access_token: 'another-token' });
  screen.appState('active'); await settle();
  assert.notEqual(screen.field('Purchase date (YYYY-MM-DD)').value, '2026-11-14'); screen.blur();
});

test('Local today and selected-week defaults stay correct on both sides of a UTC Monday boundary', () => {
  const { localToday, weekOf, shiftDate, displayDate } = utilities();
  const original = process.env.TZ;
  try {
    for (const [zone, today, monday] of [
      ['America/Los_Angeles', '2026-11-22', '2026-11-16'],
      ['Pacific/Kiritimati', '2026-11-23', '2026-11-23'],
    ]) {
      process.env.TZ = zone;
      assert.equal(localToday(new Date('2026-11-23T00:30:00Z')), today);
      assert.equal(weekOf(today), monday);
      assert.equal(shiftDate('2026-11-16', 6), '2026-11-22');
      assert.equal(displayDate('2026-11-22'), '22 Nov 2026');
    }
  } finally {
    if (original === undefined) delete process.env.TZ; else process.env.TZ = original;
  }
});

test('Quiet refresh retains an accessible action and failed loads offer a clear retry button', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved()); const store = server(f);
  f.handleBudgetRequest = () => response(500, { error: 'Temporary outage' });
  const screen = await f.restore('budget', undefined, { week }); await settle();
  assert.ok(screen.nodes().some(node => node.type === 'press' && node.props.accessibilityLabel === 'Refresh budget'));
  assert.equal(screen.button('Retry loading budget').disabled, false);
  f.handleBudgetRequest = store.handler; screen.button('Retry loading budget').onPress(); await settle();
  assert.match(screen.text(), /A fresh page/); assert.equal(hasButton(screen, 'Retry loading budget'), false);
  screen.blur();
});
