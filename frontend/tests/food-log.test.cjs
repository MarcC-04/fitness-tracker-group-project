const { test, assert, fixture, response, deferred, flush } = require('./helpers/frontend.cjs');
const day = '2026-07-01';
const clone = value => JSON.parse(JSON.stringify(value));
const read = screen => screen.text().replace(/\s+/g, ' ');
const settle = async () => { await flush(); await flush(); await flush(); };
const oats = { id: 1, name: 'Rolled oats', calories: 380, protein: 13, carbs: 60, fat: 7 };
const yoghurt = { id: 2, name: 'Greek yoghurt', calories: 97, protein: 9, carbs: 4, fat: 5 };
const writes = f => f.foodRequests.filter(call => call.method !== 'GET');
const noon = d => { const [y, m, n] = d.split('-').map(Number); return new Date(y, m - 1, n, 12).toISOString(); };

// A small in-memory backend with the same day-range semantics as the real API.
function server(f, { foods = [oats, yoghurt], logs = [] } = {}) {
  const store = { foods: clone(foods), logs: logs.map(clone), nextFood: 100, nextLog: 500,
    online: [], products: {}, searches: [], imports: [], searchResponse: null, importResponse: null };
  f.handleFoodRequest = async (url, options) => {
    const parsed = new URL(url), parts = parsed.pathname.split('/').filter(Boolean);
    const body = options.body ? JSON.parse(options.body) : null;
    if (parts[1] === 'foods' && parts[2] === 'search') {
      store.searches.push(parsed.searchParams.get('q'));
      if (store.searchResponse) return store.searchResponse(parsed.searchParams.get('q'));
      const results = store.online.map(item => ({ ...item, food_id: store.foods.find(row => row.barcode === item.barcode)?.id ?? null }));
      return response(200, { query: parsed.searchParams.get('q'), results: clone(results) });
    }
    if (parts[1] === 'foods' && parts[2] === 'barcode') {
      store.imports.push(parts[3]);
      if (store.importResponse) return store.importResponse(parts[3]);
      const existing = store.foods.find(row => row.barcode === parts[3]);
      if (existing) return response(200, clone(existing));
      const product = store.products[parts[3]];
      if (!product) return response(404, { error: 'Food not found' });
      const saved = { id: store.nextFood++, ...product, barcode: parts[3] };
      store.foods.push(saved);
      return response(201, clone(saved));
    }
    if (parts[1] === 'foods') {
      if (options.method === 'POST') {
        const saved = { id: store.nextFood++, ...body };
        store.foods.push(saved);
        return response(201, clone(saved));
      }
      return response(200, clone(store.foods));
    }
    if (options.method === 'GET') {
      const from = Date.parse(parsed.searchParams.get('from')), to = Date.parse(parsed.searchParams.get('to'));
      const rows = store.logs.filter(row => Date.parse(row.eaten_at) >= from && Date.parse(row.eaten_at) < to)
        .map(row => ({ ...row, foods: store.foods.find(item => item.id === row.food_id) }));
      return response(200, clone(rows));
    }
    if (options.method === 'POST') {
      const saved = { id: store.nextLog++, user_id: f.user.id, ...body };
      store.logs.push(saved);
      return response(201, clone(saved));
    }
    if (options.method === 'DELETE') {
      const index = store.logs.findIndex(row => String(row.id) === parts[2]);
      if (index === -1) return response(404, { error: 'Food log entry not found.' });
      const [removed] = store.logs.splice(index, 1);
      return response(200, { id: removed.id });
    }
    throw new Error('Unexpected food request');
  };
  return store;
}
async function setup(options, date = day) {
  const f = fixture(); f.raw = JSON.stringify(f.saved());
  const store = server(f, options);
  const screen = await f.restore('food-log', undefined, { date });
  await settle();
  return { f, screen, store };
}
function api() {
  const f = fixture(); f.raw = JSON.stringify(f.saved()); server(f);
  f.screen('food-log', undefined, { date: day });
  return f.foodLogApi;
}

test('Day ranges run from local midnight to the next local midnight with explicit offsets', () => {
  const { dayRange, offsetTimestamp } = api();
  const range = dayRange(day);
  const pattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/;
  assert.match(range.from, pattern); assert.match(range.to, pattern);
  assert.equal(range.from.slice(0, 19), '2026-07-01T00:00:00');
  assert.equal(range.to.slice(0, 19), '2026-07-02T00:00:00');
  assert.equal(Date.parse(range.from), new Date(2026, 6, 1).getTime());
  assert.equal(Date.parse(range.to), new Date(2026, 6, 2).getTime());
  assert.equal(dayRange('2026-12-31').to.slice(0, 10), '2027-01-01');
  for (const value of ['2026-02-30', 'today', '']) assert.equal(dayRange(value), null, value);
  // Offsets are formatted with sign, hours and minutes, including half-hour zones.
  const fake = offset => ({ getFullYear: () => 2026, getMonth: () => 0, getDate: () => 2, getHours: () => 3,
    getMinutes: () => 4, getSeconds: () => 5, getTimezoneOffset: () => offset });
  assert.equal(offsetTimestamp(fake(0)), '2026-01-02T03:04:05+00:00');
  assert.equal(offsetTimestamp(fake(-60)), '2026-01-02T03:04:05+01:00');
  assert.equal(offsetTimestamp(fake(210)), '2026-01-02T03:04:05-03:30');
  assert.equal(offsetTimestamp(fake(-345)), '2026-01-02T03:04:05+05:45');
});

test('Entries for today use the current time; other days use local noon', () => {
  const { eatenAt } = api();
  const now = new Date(2026, 6, 1, 8, 15, 30);
  assert.equal(Date.parse(eatenAt(day, day, now)), now.getTime());
  assert.equal(Date.parse(eatenAt('2026-06-30', day, now)), new Date(2026, 5, 30, 12).getTime());
});

test('Gram and nutrient inputs accept decimal commas and reject out-of-range values', () => {
  const { parseGrams, parseNutrient } = api();
  for (const [input, expected] of [['150', 150], ['12.5', 12.5], ['12,5', 12.5], [' 30 ', 30], ['.5', 0.5], ['5000', 5000]]) {
    assert.equal(parseGrams(input), expected, input);
  }
  for (const input of ['', '0', '-5', '5000.1', 'abc', '1e3', '1.000.0', 'Infinity']) assert.equal(parseGrams(input), null, input);
  assert.equal(parseNutrient('0', 'fat'), 0);
  assert.equal(parseNutrient('900', 'calories'), 900);
  assert.equal(parseNutrient('1001', 'calories'), null);
  assert.equal(parseNutrient('100.5', 'protein'), null);
  assert.equal(parseNutrient('-1', 'carbs'), null);
});

test('Totals scale per-100g values, sum, then round like the backend', () => {
  const { dayTotals, formatAmount } = api();
  const food = { id: 1, name: 'Test', calories: 200, protein: 20, carbs: 10, fat: 5 };
  const totals = dayTotals([{ id: 1, food_id: 1, grams: 150, eaten_at: '', food }, { id: 2, food_id: 1, grams: 33.3, eaten_at: '', food }]);
  assert.deepEqual(clone(totals), { calories: 366.6, protein: 36.7, carbs: 18.3, fat: 9.2 });
  assert.deepEqual(clone(dayTotals([])), { calories: 0, protein: 0, carbs: 0, fat: 0 });
  assert.equal(formatAmount(12), '12'); assert.equal(formatAmount(12.04), '12'); assert.equal(formatAmount(12.25), '12.3');
});

test('Food search matches every word case-insensitively and sorts by name', () => {
  const { matchingFoods } = api();
  const foods = [oats, yoghurt, { ...oats, id: 3, name: 'Oat milk' }];
  assert.deepEqual(clone(matchingFoods(foods, 'OAT').map(item => item.id)), [3, 1]);
  assert.deepEqual(clone(matchingFoods(foods, 'greek yog').map(item => item.id)), [2]);
  assert.deepEqual(clone(matchingFoods(foods, '  ').map(item => item.id)), [2, 3, 1]);
  assert.equal(matchingFoods(foods, '', 2).length, 2);
});

test('Response parsing rejects malformed rows and entries outside the requested day', () => {
  const { entryList, foodList, dayRange } = api();
  const range = dayRange(day);
  const row = { id: 7, food_id: 1, grams: 100, eaten_at: noon(day), foods: oats };
  assert.equal(entryList([row], range)[0].food.name, 'Rolled oats');
  assert.throws(() => entryList([{ ...row, eaten_at: noon('2026-07-02') }], range));
  assert.throws(() => entryList([{ ...row, food_id: 2 }], range));
  assert.throws(() => entryList([{ ...row, grams: 0 }], range));
  assert.throws(() => entryList({ entries: [] }, range));
  // A single bad catalogue row is skipped rather than hiding every food.
  assert.deepEqual(clone(foodList([oats, { id: 'x', name: 'Bad' }, { ...yoghurt, protein: -1 }]).map(item => item.id)), [1]);
});

test('Waits for verified authentication, then loads foods and the local day with a bearer token', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved()); server(f, { logs: [{ id: 7, food_id: 1, grams: 50, eaten_at: noon(day) }] });
  const gate = deferred(); f.handleRequest = () => gate.promise;
  const screen = f.screen('food-log', undefined, { date: day }); screen.focus(); await flush();
  assert.equal(f.foodRequests.length, 0);
  gate.resolve(response(200, { user: f.user })); await settle();
  assert.match(read(screen), /Rolled oats/);
  assert.match(read(screen), /190/);
  const logRequest = f.foodRequests.find(call => call.url.includes('/api/food-logs'));
  const params = new URL(logRequest.url).searchParams;
  assert.equal(Date.parse(params.get('from')), new Date(2026, 6, 1).getTime());
  assert.equal(Date.parse(params.get('to')), new Date(2026, 6, 2).getTime());
  assert.ok(f.foodRequests.every(call => call.headers.Authorization === 'Bearer synthetic-token'));
  screen.blur();
});

test('Shows daily totals and per-entry nutrition', async () => {
  const { screen } = await setup({ logs: [
    { id: 7, food_id: 1, grams: 50, eaten_at: noon(day) },
    { id: 8, food_id: 2, grams: 200, eaten_at: noon(day) },
  ] });
  const text = read(screen);
  assert.match(text, /2 entries/);
  // 50g oats = 190 kcal; 200g yoghurt = 194 kcal.
  assert.match(text, /384\s+kcal/);
  assert.match(text, /190 kcal/); assert.match(text, /194 kcal/);
  assert.match(text, /Protein\s+24.5 g/);
  screen.blur();
});

test('Shows an empty state for a day with no entries', async () => {
  const { screen } = await setup();
  assert.match(read(screen), /Nothing logged yet/);
  assert.match(read(screen), /0\s+kcal/);
  screen.blur();
});

test('Logs an existing food with validated grams at local noon for a past day', async () => {
  const { f, screen, store } = await setup();
  screen.button('Log food').onPress(); await settle();
  assert.equal(writes(f).length, 0);
  assert.match(screen.field('Search foods').error, /Choose a food/);
  assert.match(screen.field('Amount (g)').error, /above 0/);

  screen.field('Search foods').onChangeText('yog'); await settle();
  assert.doesNotMatch(read(screen), /Rolled oats/);
  screen.button('Choose Greek yoghurt').onPress(); await settle();
  screen.field('Amount (g)').onChangeText('150,5'); await settle();
  assert.match(read(screen), /150.5 g of Greek yoghurt ≈ 146 kcal/);
  screen.button('Log food').onPress(); await settle();

  const [post] = writes(f);
  assert.equal(post.method, 'POST');
  const body = JSON.parse(post.body);
  assert.deepEqual({ ...body, eaten_at: undefined }, { food_id: 2, grams: 150.5, eaten_at: undefined });
  assert.equal(Date.parse(body.eaten_at), new Date(2026, 6, 1, 12).getTime());
  assert.equal(store.logs.length, 1);
  assert.match(read(screen), /Food logged/);
  assert.match(read(screen), /1 entry/);
  assert.equal(screen.field('Amount (g)').value, '');
  screen.blur();
});

test('Creates a new food, then logs it', async () => {
  const { f, screen, store } = await setup();
  screen.option('New food').onPress(); await settle();
  screen.button('Save food and log it').onPress(); await settle();
  assert.equal(writes(f).length, 0);
  assert.match(screen.field('Food name').error, /1-200/);
  assert.match(screen.field('Calories (kcal)').error, /0-1000/);

  screen.field('Food name').onChangeText('  Banana ');
  screen.field('Calories (kcal)').onChangeText('89');
  screen.field('Protein (g)').onChangeText('1,1');
  screen.field('Carbs (g)').onChangeText('23');
  screen.field('Fat (g)').onChangeText('0.3');
  screen.field('Amount (g)').onChangeText('120'); await settle();
  screen.button('Save food and log it').onPress(); await settle();

  const [createFood, createLog] = writes(f);
  assert.ok(createFood.url.endsWith('/api/foods'));
  assert.deepEqual(JSON.parse(createFood.body), { name: 'Banana', calories: 89, protein: 1.1, carbs: 23, fat: 0.3 });
  assert.equal(JSON.parse(createLog.body).food_id, 100);
  assert.equal(store.logs.length, 1);
  assert.match(read(screen), /Banana/);
  assert.match(read(screen), /106.8\s+kcal/);
  screen.blur();
});

test('Removing an entry requires confirmation and refreshes totals', async () => {
  const { f, screen, store } = await setup({ logs: [{ id: 7, food_id: 1, grams: 50, eaten_at: noon(day) }] });
  screen.button('Remove').onPress(); await settle();
  assert.equal(writes(f).length, 0);
  assert.match(read(screen), /Remove Rolled oats\?/);
  screen.button('Keep entry').onPress(); await settle();
  assert.doesNotMatch(read(screen), /Remove Rolled oats\?/);

  screen.button('Remove').onPress(); await settle();
  screen.button('Remove entry').onPress(); await settle();
  const [remove] = writes(f);
  assert.equal(remove.method, 'DELETE');
  assert.ok(remove.url.endsWith('/api/food-logs/7'));
  assert.equal(store.logs.length, 0);
  assert.match(read(screen), /Entry removed/);
  assert.match(read(screen), /Nothing logged yet/);
  screen.blur();
});

test('A validation error from the server is shown without reloading or duplicating', async () => {
  const { f, screen } = await setup();
  const original = f.handleFoodRequest;
  f.handleFoodRequest = async (url, options) => options.method === 'POST'
    ? response(400, { error: 'food_id does not match an existing food.' }) : original(url, options);
  screen.button('Choose Rolled oats').onPress();
  screen.field('Amount (g)').onChangeText('40'); await settle();
  const reads = f.foodRequests.length;
  screen.button('Log food').onPress(); await settle();
  assert.match(read(screen), /food_id does not match an existing food/);
  assert.equal(f.foodRequests.length, reads + 1);
  screen.blur();
});

test('An unconfirmed save reloads before allowing another write', async () => {
  const { f, screen, store } = await setup();
  const original = f.handleFoodRequest;
  f.handleFoodRequest = async (url, options) => {
    if (options.method === 'POST') { await original(url, options); return response(503, {}); }
    return original(url, options);
  };
  screen.button('Choose Rolled oats').onPress();
  screen.field('Amount (g)').onChangeText('40'); await settle();
  screen.button('Log food').onPress(); await settle();
  assert.equal(store.logs.length, 1);
  assert.match(read(screen), /food log service is unavailable/);
  assert.match(read(screen), /Check your log before adding again/);
  // The reload shows the entry that was actually saved.
  assert.match(read(screen), /1 entry/);
  screen.blur();
});

test('Load failures offer a retry', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved()); const store = server(f);
  const original = f.handleFoodRequest;
  let fail = true;
  f.handleFoodRequest = async (url, options) => fail ? response(500, { error: 'Could not access food logs. Please try again later.' }) : original(url, options);
  const screen = await f.restore('food-log', undefined, { date: day }); await settle();
  assert.match(read(screen), /Could not access food logs/);
  fail = false;
  screen.button('Retry loading food log').onPress(); await settle();
  assert.match(read(screen), /Nothing logged yet/);
  assert.equal(store.logs.length, 0);
  screen.blur();
});

test('Day navigation replaces the date parameter', async () => {
  const { screen } = await setup();
  screen.button('Previous day').onPress(); await settle();
  assert.deepEqual(clone(screen.params()), { date: '2026-06-30' });
  assert.match(read(screen), /30 Jun 2026/);
  screen.button('Next day').onPress(); await settle();
  screen.button('Next day').onPress(); await settle();
  assert.deepEqual(clone(screen.params()), { date: '2026-07-02' });
  screen.blur();
});

test('Dashboard links to the food log', async () => {
  const f = fixture(); f.raw = JSON.stringify(f.saved()); server(f);
  f.handleBudgetRequest = async () => response(200, { week_start: '', week_end: '', weekly_budget_cents: null,
    total_spent_cents: 0, remaining_budget_cents: null, over_budget: null });
  const screen = await f.restore('dashboard'); await settle();
  screen.button('Food Log').onPress();
  assert.ok(screen.routes.includes('/food-log'));
  screen.blur();
});

// Open Food Facts name search
const coles = { barcode: '9310645356686', name: 'Rolled Oats', brand: 'Coles', quantity: '1800 g' };
const quaker = { barcode: '4901198103794', name: 'Quaker Oats', brand: null, quantity: null };
const colesProduct = { name: 'Rolled Oats', calories: 380, protein: 13.1, carbs: 66.8, fat: 8.9 };
async function online(options = {}) {
  const context = await setup(options);
  context.store.online = [coles, quaker];
  context.store.products[coles.barcode] = colesProduct;
  return context;
}
async function searchFor(f, screen, value) {
  screen.field('Search foods').onChangeText(value); await settle();
  await f.advance(600); await settle();
}

test('Unified search filters saved foods immediately and debounces external queries for 600 ms', async () => {
  const { f, screen, store } = await online();
  assert.ok(!screen.buttons().some(button => button.title === 'Search Open Food Facts'));
  screen.field('Search foods').onChangeText('oa'); await settle();
  assert.ok(screen.button('Choose Rolled oats'));
  assert.doesNotMatch(read(screen), /Greek yoghurt/);
  await f.advance(1000);
  assert.equal(store.searches.length, 0, 'Two characters must not search externally');
  screen.field('Search foods').onChangeText('oat'); await settle();
  await f.advance(599);
  assert.equal(store.searches.length, 0);
  screen.field('Search foods').onChangeText('  oats '); await settle();
  await f.advance(599);
  assert.equal(store.searches.length, 0, 'Typing restarts the delay');
  await f.advance(1); await settle();
  assert.deepEqual(clone(store.searches), ['oats']);
  const call = f.foodRequests.find(request => request.url.includes('/api/foods/search'));
  assert.equal(call.headers.Authorization, 'Bearer synthetic-token');
  assert.equal(writes(f).length, 0);
  screen.blur();
});

test('Shows online results with brand, size and a Saved tag for known products', async () => {
  const { f, screen } = await online({ foods: [oats, yoghurt, { id: 9, name: 'Quaker Oats', calories: 370, protein: 13, carbs: 60, fat: 7, barcode: quaker.barcode }] });
  await searchFor(f, screen, 'oats');
  const text = read(screen);
  assert.match(text, /Online catalogue · Open Food Facts/);
  assert.equal((text.match(/Open Food Facts/g) || []).length, 1);
  assert.match(text, /Rolled Oats Coles · 1800 g/);
  assert.match(text, /Quaker Oats Saved/);
  assert.ok(text.indexOf('Saved foods') < text.indexOf('Online catalogue'));
  assert.ok(screen.button('Use Rolled Oats, Coles · 1800 g'));
  assert.ok(screen.button('Use Quaker Oats'));
  screen.blur();
});

test('Choosing a new online product imports it by barcode, selects it and logs it', async () => {
  const { f, screen, store } = await online();
  await searchFor(f, screen, 'oats');
  screen.button('Use Rolled Oats, Coles · 1800 g').onPress(); await settle();
  assert.deepEqual(clone(store.imports), [coles.barcode]);
  assert.match(read(screen), /Selected food .* per 100 g Rolled Oats/);
  screen.button('Change food');
  screen.field('Amount (g)').onChangeText('40'); await settle();
  assert.match(read(screen), /40 g of Rolled Oats ≈ 152 kcal/);
  screen.button('Log food').onPress(); await settle();
  const [post] = writes(f);
  assert.equal(JSON.parse(post.body).food_id, 100);
  assert.match(read(screen), /Food logged/);
  // The form and the online results reset after logging.
  assert.doesNotMatch(read(screen), /Open Food Facts results/);
  screen.blur();
});

test('Choosing an already-saved online product skips the import', async () => {
  const saved = { id: 9, name: 'Quaker Oats', calories: 370, protein: 13, carbs: 60, fat: 7, barcode: quaker.barcode };
  const { f, screen, store } = await online({ foods: [oats, saved] });
  await searchFor(f, screen, 'oats');
  screen.button('Use Quaker Oats').onPress(); await settle();
  assert.equal(store.imports.length, 0);
  assert.match(read(screen), /Selected food .* per 100 g Quaker Oats/);
  screen.button('Change food');
  screen.blur();
});

test('Grams typed while a product is importing are kept', async () => {
  const { f, screen, store } = await online();
  const gate = deferred();
  store.importResponse = () => gate.promise;
  await searchFor(f, screen, 'oats');
  screen.button('Use Rolled Oats, Coles · 1800 g').onPress(); await settle();
  assert.match(read(screen), /Adding\.\.\./);
  assert.equal(screen.button('Use Quaker Oats').disabled, true);
  screen.field('Amount (g)').onChangeText('55'); await settle();
  gate.resolve(response(201, { id: 100, ...colesProduct, barcode: coles.barcode })); await settle();
  assert.match(read(screen), /Selected food .* per 100 g Rolled Oats/);
  screen.button('Change food');
  assert.equal(screen.field('Amount (g)').value, '55');
  screen.blur();
});

test('Shows search and import failures without selecting anything', async () => {
  const { f, screen, store } = await online();
  store.searchResponse = () => response(429, { error: 'Online food search is busy. Please try again in a minute.' });
  await searchFor(f, screen, 'oats');
  assert.match(read(screen), /Online food search is busy/);

  store.searchResponse = null;
  store.importResponse = () => response(502, { error: 'Food database returned invalid or incomplete product data' });
  const retry = screen.button('Retry search');
  retry.onPress(); retry.onPress(); await settle();
  assert.equal(store.searches.length, 2, 'Repeated retry presses share one request');
  screen.button('Use Rolled Oats, Coles · 1800 g').onPress(); await settle();
  assert.match(read(screen), /invalid or incomplete product data/);
  assert.equal(screen.field('Search foods').value, 'oats');
  assert.equal(writes(f).length, 0);
  // Another product can still be tried.
  assert.equal(screen.button('Use Quaker Oats').disabled, false);
  screen.blur();
});

test('Shows when an online search finds nothing', async () => {
  const { f, screen, store } = await online();
  store.online = [];
  await searchFor(f, screen, 'zzzz');
  assert.match(read(screen), /No products with full nutrition found for “zzzz”/);
  screen.blur();
});

test('Shows a loading indicator and ignores a search after a saved food is logged', async () => {
  const { f, screen, store } = await online();
  const slow = deferred();
  store.searchResponse = () => slow.promise;
  await searchFor(f, screen, 'oats');
  assert.match(read(screen), /Searching\.\.\./);
  assert.ok(screen.nodes().some(node => node.type === 'spinner' && node.props.accessibilityLabel === 'Searching Open Food Facts'));
  // The user picks a saved food and logs it before the search returns.
  screen.field('Search foods').onChangeText('greek'); await settle();
  screen.button('Choose Greek yoghurt').onPress();
  screen.field('Amount (g)').onChangeText('100'); await settle();
  screen.button('Log food').onPress(); await settle();
  assert.equal(writes(f).length, 1);
  slow.resolve(response(200, { query: 'oats', results: [{ ...coles, food_id: null }] })); await settle();
  assert.doesNotMatch(read(screen), /Coles|Open Food Facts results/);
  screen.blur();
});

test('Rejects malformed search responses', () => {
  const { onlineResults, onlineSearchReady, resultDetails } = api();
  assert.equal(onlineResults({ results: [{ ...coles, food_id: null }] })[0].name, 'Rolled Oats');
  for (const bad of [{}, { results: {} }, { results: [{ ...coles, barcode: '12' }] }, { results: [{ ...coles, food_id: '1' }] },
    { results: [{ ...coles, brand: '' }] }, { results: [{ ...coles, name: ' ' }] }]) {
    assert.throws(() => onlineResults(bad), undefined, JSON.stringify(bad));
  }
  assert.equal(onlineSearchReady('oa'), false);
  assert.equal(onlineSearchReady('a'), false); assert.equal(onlineSearchReady('a!'), false);
  assert.equal(onlineSearchReady('7up'), true); assert.equal(onlineSearchReady('x'.repeat(101)), false);
  assert.equal(resultDetails({ ...coles, food_id: null }), 'Coles · 1800 g');
  assert.equal(resultDetails({ ...quaker, food_id: null }), '');
});


test('Repeated queries reuse results despite casing, whitespace and portion edits', async () => {
  const { f, screen, store } = await online();
  await searchFor(f, screen, 'oats');
  screen.field('Amount (g)').onChangeText('40'); await settle();
  await searchFor(f, screen, '  OATS  ');
  assert.deepEqual(clone(store.searches), ['oats']);
  screen.field('Search foods').onChangeText(''); await settle();
  assert.doesNotMatch(read(screen), /Rolled Oats|Open Food Facts results/);
  await f.advance(1000);
  assert.equal(store.searches.length, 1);
  await searchFor(f, screen, 'oats');
  assert.ok(screen.button('Use Rolled Oats, Coles · 1800 g'));
  assert.equal(store.searches.length, 1, 'Clearing the input resets results without losing the cache');
  screen.blur();
});

test('Typing a different query cancels the old request and never shows its late results', async () => {
  const { f, screen, store } = await online(), slow = deferred();
  store.searchResponse = () => slow.promise;
  await searchFor(f, screen, 'oats');
  const request = f.foodRequests.find(call => call.url.includes('/api/foods/search'));
  screen.field('Search foods').onChangeText('milk'); await settle();
  assert.equal(request.signal.aborted, true);
  slow.resolve(response(200, { results: [{ ...coles, food_id: null }] })); await settle();
  assert.doesNotMatch(read(screen), /Coles|Open Food Facts results/);
  store.searchResponse = null;
  store.online = [{ barcode: '12345678', name: 'Whole milk', brand: null, quantity: null }];
  await f.advance(600); await settle();
  assert.deepEqual(clone(store.searches), ['oats', 'milk']);
  assert.ok(screen.button('Use Whole milk'));
  assert.doesNotMatch(read(screen), /Coles/);
  screen.blur();
});

test('Clearing the query cancels both a queued search and an in-flight search', async () => {
  const { f, screen, store } = await online(), slow = deferred();
  screen.field('Search foods').onChangeText('oats'); await settle();
  await f.advance(300);
  screen.field('Search foods').onChangeText(''); await settle();
  await f.advance(600);
  assert.equal(store.searches.length, 0);
  store.searchResponse = () => slow.promise;
  await searchFor(f, screen, 'oats');
  const request = f.foodRequests.find(call => call.url.includes('/api/foods/search'));
  screen.field('Search foods').onChangeText(''); await settle();
  assert.equal(request.signal.aborted, true);
  slow.resolve(response(200, { results: [{ ...coles, food_id: null }] })); await settle();
  assert.doesNotMatch(read(screen), /Coles|Searching Open Food Facts|Open Food Facts results/);
  assert.equal(store.searches.length, 1);
  screen.blur();
});

for (const leave of ['manual food creation', 'screen blur', 'logout']) {
  test(`A queued external search stops on ${leave}`, async () => {
    const { f, screen, store } = await online();
    screen.field('Search foods').onChangeText('oats'); await settle();
    if (leave === 'manual food creation') screen.option('New food').onPress();
    else if (leave === 'screen blur') screen.blur();
    else {
      f.handleRequest = async () => response(204);
      await screen.button('Log out').onPress();
    }
    await settle(); await f.advance(600);
    assert.equal(store.searches.length, 0);
    screen.blur();
    assert.equal(f.timers.size, 0);
  });
}

test('Clearing the search while importing does not select a product from the old query', async () => {
  const { f, screen, store } = await online(), gate = deferred();
  store.importResponse = () => gate.promise;
  await searchFor(f, screen, 'oats');
  screen.button('Use Rolled Oats, Coles · 1800 g').onPress(); await settle();
  screen.field('Search foods').onChangeText(''); await settle();
  gate.resolve(response(201, { id: 100, ...colesProduct, barcode: coles.barcode })); await settle();
  assert.equal(screen.field('Search foods').value, '');
  assert.doesNotMatch(read(screen), /Coles|Open Food Facts results/);
  screen.blur();
});

for (const [width, fontScale] of [[320, 1], [390, 1], [1100, 1.8]]) {
  test(`Diary precedes the form with existing entries at ${width}px and font scale ${fontScale}`, async () => {
    const { f, screen } = await setup({ logs: [{ id: 1, food_id: oats.id, grams: 100, eaten_at: noon(day) }] });
    f.viewport = { width, height: 800, fontScale };
    const sections = screen.nodes().filter(n => ['food-log-form', 'food-log-entries'].includes(n.props?.testID));
    assert.deepEqual(sections.map(n => n.props.testID), ['food-log-entries', 'food-log-form']);
    screen.button('Add food');
    screen.blur();
  });
}

test('Empty mobile diary keeps the add form first', async () => {
  const { f, screen } = await setup(); f.viewport.width = 390;
  const sections = screen.nodes().filter(n => ['food-log-form', 'food-log-entries'].includes(n.props?.testID));
  assert.deepEqual(sections.map(n => n.props.testID), ['food-log-form', 'food-log-entries']);
  screen.blur();
});

test('Add food scrolls to the form and focuses search or the selected portion without writing', async () => {
  const { f, screen } = await setup({ logs: [{ id: 1, food_id: oats.id, grams: 100, eaten_at: noon(day) }] });
  f.viewport.width = 390;
  let scrolled, searchFocused = 0, amountFocused = 0;
  const scroll = screen.nodes().find(n => n.type === 'scroll');
  scroll.props.ref.current = { scrollTo: value => { scrolled = value; } };
  const form = screen.nodes().find(n => n.props?.testID === 'food-log-form');
  form.props.onLayout({ nativeEvent: { layout: { y: 400 } } });
  const content = screen.nodes().find(n => n.props?.onLayout && !n.props.testID);
  content.props.onLayout({ nativeEvent: { layout: { y: 200 } } });
  screen.field('Search foods').inputRef.current = { focus: () => { searchFocused++; } };
  screen.button('Add food').onPress();
  assert.deepEqual(clone(scrolled), { y: 600, animated: false }); assert.equal(searchFocused, 1);
  screen.button('Choose Rolled oats').onPress(); await settle();
  screen.field('Amount (g)').inputRef.current = { focus: () => { amountFocused++; } };
  screen.button('Add food').onPress(); assert.equal(amountFocused, 1);
  assert.equal(writes(f).length, 0); screen.blur();
});

test('Change food preserves the portion, returns search and logs only after explicit submit', async () => {
  const { f, screen } = await setup();
  screen.button('Choose Rolled oats').onPress();
  screen.field('Amount (g)').onChangeText('150'); await settle();
  screen.button('Change food').onPress(); await settle();
  assert.equal(screen.field('Search foods').value, '');
  assert.equal(screen.field('Amount (g)').value, '150');
  assert.equal(writes(f).length, 0);
  screen.button('Choose Greek yoghurt').onPress(); await settle();
  assert.match(read(screen), /150 g of Greek yoghurt/);
  const submit = screen.button('Log food'); submit.onPress(); submit.onPress(); await settle();
  assert.equal(writes(f).length, 1); assert.equal(JSON.parse(writes(f)[0].body).food_id, yoghurt.id);
  screen.blur();
});

test('Manual nutrition requires explicit zero values and never treats blanks as zero', async () => {
  const { f, screen } = await setup(); screen.option('New food').onPress(); await settle();
  screen.field('Food name').onChangeText('Water'); screen.field('Amount (g)').onChangeText('250'); await settle();
  assert.match(read(screen), /All nutrition fields are required.*Enter 0/);
  screen.button('Save food and log it').onPress(); await settle();
  assert.equal(writes(f).length, 0);
  for (const label of ['Calories (kcal)', 'Protein (g)', 'Carbs (g)', 'Fat (g)']) {
    assert.ok(screen.field(label).error); screen.field(label).onChangeText('0'); await settle();
  }
  screen.button('Save food and log it').onPress(); await settle();
  assert.equal(writes(f).length, 2);
  const food = JSON.parse(writes(f)[0].body);
  assert.deepEqual(food, { name: 'Water', calories: 0, protein: 0, carbs: 0, fat: 0 });
  screen.blur();
});


test('Saved food results expand on demand and reset when the query changes without writes', async () => {
  const foods = Array.from({length: 12}, (_, i) => ({...oats, id: i+1, name: 'Food '+String(i+1).padStart(2,'0')}));
  const {f,screen} = await setup({foods});
  const choices = () => screen.nodes().filter(n => n.props?.accessibilityLabel?.startsWith('Choose Food '));
  assert.equal(choices().length,3); screen.button('Show more saved foods').onPress(); await settle();
  assert.equal(choices().length,8); screen.button('Show more saved foods').onPress(); await settle();
  assert.equal(choices().length,12);
  screen.field('Search foods').onChangeText('Food 01'); await settle(); assert.equal(choices().length,1);
  screen.field('Search foods').onChangeText(''); await settle(); assert.equal(choices().length,3);
  assert.equal(writes(f).length,0); screen.blur();
});

test('Showing more online results reuses the loaded search and does not import or log a product', async () => {
  const {f,screen,store} = await online();
  store.online=Array.from({length:7},(_,i)=>({...coles,barcode:String(9000000000000+i),name:'Oats '+i}));
  await searchFor(f,screen,'oats');
  const results=()=>screen.nodes().filter(n=>n.props?.accessibilityLabel?.startsWith('Use Oats '));
  assert.equal(results().length,3); screen.button('Show more online foods').onPress(); await settle();
  assert.equal(results().length,7); assert.equal(store.searches.length,1);
  assert.equal(store.imports.length,0); assert.equal(writes(f).length,0); screen.blur();
});
