const { test, assert, fixture, createRouter, flush } = require('./helpers/frontend.cjs');
const field = (screen, label) => screen.nodes().find(n => n.props.accessibilityLabel === label && typeof n.props.onChangeText === 'function').props;
const set = (screen, label, value) => field(screen,label).onChangeText(value);
async function calculator() {
  const f = fixture(); f.raw = JSON.stringify(f.saved());
  const screen = await f.restore('bmrcalculator'); await flush(); return { f, screen };
}
function fill(screen, gender = 'Male') {
  set(screen,'Age in years','30'); screen.option(gender).onPress();
  set(screen,'Height in metres','1'); set(screen,'Additional height in centimetres','80'); set(screen,'Weight in kilograms','80');
}
for (const platform of ['web','ios','android']) test(`${platform}: Profile opens BMR while navigation retains exactly five tabs`, async () => {
  const f = fixture(platform); f.raw = JSON.stringify(f.saved()); const router = createRouter(['/profile']);
  const profile = await f.restore('profile', router);
  assert.deepEqual(Array.from(profile.tabs(), t => t.title), ['Home','Workouts','Food Log','Budget','Profile']);
  assert.equal(profile.routeOptions('bmrcalculator').href, null);
  profile.button('BMR Calculator').onPress(); assert.deepEqual(router.stack, ['/profile','/bmrcalculator']); profile.blur();
  const bmr = await f.restore('bmrcalculator',router); assert.match(bmr.text(), /BMR Calculator/);
  bmr.routeOptions('bmrcalculator').headerLeft().props.onPress();
  assert.deepEqual(router.stack, ['/profile']);
});
test('Direct BMR route calculates and its Back action has a Profile fallback', async () => {
  const f = fixture(), router = createRouter(['/bmrcalculator']); f.raw = JSON.stringify(f.saved()); const screen = await f.restore('bmrcalculator',router);
  fill(screen); screen.button('Calculate BMR').onPress(); assert.match(screen.text(), /Your BMR is 1780 kcal per day/);
  screen.routeOptions('bmrcalculator').headerLeft().props.onPress(); assert.deepEqual(router.stack, ['/profile']);
});
test('Female metric BMR preserves the original formula and result clearing on changes', async () => {
  const { screen } = await calculator(); fill(screen,'Female'); screen.button('Calculate BMR').onPress();
  assert.match(screen.text(), /Your BMR is 1614 kcal per day/);
  set(screen,'Age in years','31'); assert.doesNotMatch(screen.text(), /Your BMR is/);
});
test('Imperial feet/inches and stone/pounds preserve their conversions', async () => {
  const { screen } = await calculator();
  set(screen,'Age in years','30'); screen.option('Male').onPress(); screen.option('Feet & inches').onPress(); screen.option('Stone & pounds').onPress();
  set(screen,'Height in feet','5'); set(screen,'Additional height in inches','10'); set(screen,'Weight in stone','12'); set(screen,'Additional weight in pounds','8');
  screen.button('Calculate BMR').onPress(); assert.match(screen.text(), /Your BMR is 1765 kcal per day/);
});
for (const [label,value,message] of [['Age in years','17',/age between 18 and 120/],['Height in metres','4',/Height must be between/],
  ['Weight in kilograms','9',/Weight must be between/],['Weight in kilograms','NaN',/valid weight/]]) test(`BMR retains validation: ${label}=${value}`, async () => {
    const { screen } = await calculator(); fill(screen); set(screen,label,value); screen.button('Calculate BMR').onPress();
    assert.match(screen.text(),message); assert.doesNotMatch(screen.text(), /Your BMR is/);
});
test('BMR requires all details and a gender without making network writes', async () => {
  const { f, screen } = await calculator(); screen.button('Calculate BMR').onPress(); await flush();
  assert.match(screen.text(), /Please enter all details and select a gender/); assert.equal(f.allRequests.filter(r => r.method && r.method !== 'GET').length,0);
});

test('The installed Expo tab router returns from BMR to its caller with the actual layout configuration', () => {
  const { TabRouter } = require('../node_modules/expo-router/build/react-navigation/routers/TabRouter.js');
  const screen = fixture().screen('bmrcalculator');
  const router = TabRouter({ backBehavior: screen.navigatorOptions().backBehavior });
  const options = { routeNames: ['dashboard','profile','budget','bmrcalculator'], routeParamList: {}, routeGetIdList: {} };
  for (const caller of ['profile','budget']) {
    let state = router.getInitialState(options);
    for (const name of [caller,'bmrcalculator']) state = router.getStateForAction(state, { type: 'NAVIGATE', payload: { name } }, options);
    state = router.getStateForAction(state, { type: 'GO_BACK' }, options);
    assert.equal(state.routes[state.index].name, caller);
  }
});

for (const platform of ['web', 'ios', 'android']) test(`${platform}: Info moves to Profile while Food Log is a primary tab`, async () => {
  const f = fixture(platform); f.raw = JSON.stringify(f.saved());
  const router = createRouter(['/profile']);
  const profile = await f.restore('profile', router);
  assert.deepEqual(Array.from(profile.tabs(), tab => tab.name), ['dashboard', 'workouts', 'food-log', 'budget', 'profile']);
  assert.equal(profile.routeOptions('info').href, null);
  profile.button('Info & help').onPress();
  assert.equal(router.stack.at(-1), '/info');
  profile.blur();
  const info = f.screen('info', router);
  assert.match(info.text(), /About GetFitGetRich/);
  info.button('Go to Profile').onPress();
  assert.equal(router.stack.at(-1), '/profile');
  info.tab('Food Log').onPress();
  assert.equal(router.stack.at(-1), '/food-log');
  assert.equal(f.allRequests.filter(call => call.method && call.method !== 'GET').length, 0);
});

test('Food Log and hidden Info participate in tab Back history without duplicate screens', () => {
  const { TabRouter } = require('../node_modules/expo-router/build/react-navigation/routers/TabRouter.js');
  const screen = fixture().screen('profile');
  const names = ['dashboard', 'workouts', 'food-log', 'budget', 'profile', 'info', 'bmrcalculator', 'aisupportbot'];
  const router = TabRouter({ backBehavior: screen.navigatorOptions().backBehavior });
  const options = { routeNames: names, routeParamList: {}, routeGetIdList: {} };
  let state = router.getInitialState(options);
  for (const name of ['profile', 'info', 'food-log', 'budget', 'food-log']) {
    state = router.getStateForAction(state, { type: 'NAVIGATE', payload: { name } }, options);
  }
  assert.equal(state.routes.length, names.length);
  assert.equal(new Set(state.history.map(entry => entry.key)).size, state.history.length);
  for (const expected of ['budget', 'info', 'profile', 'dashboard']) {
    state = router.getStateForAction(state, { type: 'GO_BACK' }, options);
    assert.equal(state.routes[state.index].name, expected);
  }
});
