const { test, assert, fixture, createRouter, flush } = require('./helpers/frontend.cjs');
const field = (screen, label) => screen.nodes().find(n => n.type === 'input' && n.props.accessibilityLabel === label).props;
const set = (screen, label, value) => field(screen,label).onChangeText(value);
function fill(screen, gender = 'Male') {
  set(screen,'Age in years','30'); screen.option(gender).onPress();
  set(screen,'Height in metres','1'); set(screen,'Additional height in centimetres','80'); set(screen,'Weight in kilograms','80');
}
for (const platform of ['web','ios','android']) test(`${platform}: Profile opens BMR while navigation retains exactly five tabs`, async () => {
  const f = fixture(platform); f.raw = JSON.stringify(f.saved()); const router = createRouter(['/profile']);
  const profile = await f.restore('profile', router);
  assert.deepEqual(Array.from(profile.tabs(), t => t.title), ['Home','Workouts','Budget','Profile','Info']);
  assert.equal(profile.routeOptions('bmrcalculator').href, null);
  profile.button('BMR Calculator').onPress(); assert.deepEqual(router.stack, ['/profile','/bmrcalculator']); profile.blur();
  const bmr = f.screen('bmrcalculator',router); assert.match(bmr.text(), /BMR Calculator/);
  bmr.routeOptions('bmrcalculator').headerLeft().props.onPress();
  assert.deepEqual(router.stack, ['/profile']);
});
test('Direct BMR route calculates and its Back action has a Profile fallback', async () => {
  const f = fixture(), router = createRouter(['/bmrcalculator']); const screen = f.screen('bmrcalculator',router);
  fill(screen); screen.option('Calculate BMR').onPress(); assert.match(screen.text(), /Your BMR is 1780 kcal per day/);
  screen.routeOptions('bmrcalculator').headerLeft().props.onPress(); assert.deepEqual(router.stack, ['/profile']);
});
test('Female metric BMR preserves the original formula and result clearing on changes', () => {
  const screen = fixture().screen('bmrcalculator'); fill(screen,'Female'); screen.option('Calculate BMR').onPress();
  assert.match(screen.text(), /Your BMR is 1614 kcal per day/);
  set(screen,'Age in years','31'); assert.doesNotMatch(screen.text(), /Your BMR is/);
});
test('Imperial feet/inches and stone/pounds preserve their conversions', () => {
  const screen = fixture().screen('bmrcalculator');
  set(screen,'Age in years','30'); screen.option('Male').onPress(); screen.option('Feet & inches').onPress(); screen.option('Stone & pounds').onPress();
  set(screen,'Height in feet','5'); set(screen,'Additional height in inches','10'); set(screen,'Weight in stone','12'); set(screen,'Additional weight in pounds','8');
  screen.option('Calculate BMR').onPress(); assert.match(screen.text(), /Your BMR is 1765 kcal per day/);
});
for (const [label,value,message] of [['Age in years','17',/age between 18 and 120/],['Height in metres','4',/Height must be between/],
  ['Weight in kilograms','9',/Weight must be between/],['Weight in kilograms','NaN',/valid weight/]]) test(`BMR retains validation: ${label}=${value}`, () => {
    const screen = fixture().screen('bmrcalculator'); fill(screen); set(screen,label,value); screen.option('Calculate BMR').onPress();
    assert.match(screen.text(),message); assert.doesNotMatch(screen.text(), /Your BMR is/);
});
test('BMR requires all details and a gender without making network writes', async () => {
  const f=fixture(),screen=f.screen('bmrcalculator'); screen.option('Calculate BMR').onPress(); await flush();
  assert.match(screen.text(), /Please enter all details and select a gender/); assert.equal(f.allRequests.length,0);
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
