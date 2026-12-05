const { test, assert, fixture, response, deferred, flush } = require('./helpers/frontend.cjs');
const labels = ['Age in years','Height in metres','Additional height in centimetres','Weight in kilograms'];
const field = (screen,label) => screen.nodes().find(n=>n.props.accessibilityLabel===label && typeof n.props.onChangeText==='function')?.props;
const value = (screen,label) => field(screen,label)?.value;
const set = (screen,label,text) => { assert.ok(field(screen,label),'Missing input '+label);field(screen,label).onChangeText(text); };
const noWrites = f => assert.equal(f.allRequests.filter(r=>r.method && r.method!=='GET').length,0);
async function setup(profile={}, platform='web', configure=()=>{}) {
  const f=fixture(platform);f.raw=JSON.stringify(f.saved());Object.assign(f.profile,profile);configure(f);
  const screen=await f.restore('bmrcalculator');await flush();return {f,screen};
}
const close = (actual,expected) => assert.ok(Math.abs(Number(actual)-expected)<0.00001,String(actual)+' vs '+expected);

for(const platform of ['web','ios','android']) test(platform+': completed Profile prefills age, cm height and kg weight without assuming gender',async()=>{
  const {f,screen}=await setup({age:32,height_cm:182.5,weight_kg:82.6,gender:'Male'},platform);
  assert.deepEqual(labels.map(label=>value(screen,label)),['32','1','82.5','82.6']);
  assert.equal(screen.option('Male').accessibilityState.selected,false);assert.equal(screen.option('Female').accessibilityState.selected,false);
  assert.equal(f.profileRequests.length,1);assert.equal(f.profileRequests[0].method,'GET');
  assert.equal(f.profileRequests[0].headers.Authorization,'Bearer synthetic-token');
  screen.button('Calculate BMR').onPress();assert.match(screen.text(),/select a gender/);noWrites(f);screen.blur();
});

test('No saved measurements means empty fields and descriptive placeholders in both unit modes',async()=>{
  const {f,screen}=await setup();
  for(const label of labels){assert.equal(value(screen,label),'');assert.ok(field(screen,label).placeholder);assert.doesNotMatch(field(screen,label).placeholder,/\d/);}
  screen.option('Feet & inches').onPress();screen.option('Stone & pounds').onPress();
  for(const label of ['Height in feet','Additional height in inches','Weight in stone','Additional weight in pounds']){
    assert.equal(value(screen,label),'');assert.doesNotMatch(field(screen,label).placeholder,/\d/);
  }
  noWrites(f);screen.blur();
});

for(const [profile,expected] of [
  [{age:17,height_cm:180,weight_kg:80},['','1','80','80']],
  [{age:121,height_cm:180,weight_kg:80},['','1','80','80']],
  [{age:24.5,height_cm:180,weight_kg:80},['','1','80','80']],
  [{age:'30',height_cm:180,weight_kg:80},['','1','80','80']],
  [{age:30,height_cm:49,weight_kg:80},['30','','','80']],
  [{age:30,height_cm:301,weight_kg:80},['30','','','80']],
  [{age:30,height_cm:'180',weight_kg:80},['30','','','80']],
  [{age:30,height_cm:180,weight_kg:9},['30','1','80','']],
  [{age:30,height_cm:180,weight_kg:501},['30','1','80','']],
  [{age:null,height_cm:null,weight_kg:'80'},['','','','']],
]) test('Invalid/missing values leave only their own inputs empty: '+JSON.stringify(profile),async()=>{
  const {screen}=await setup(profile);assert.deepEqual(labels.map(label=>value(screen,label)),expected);screen.blur();
});

test('Profile measurements convert to feet/inches and stone/pounds, then return to the original metric values',async()=>{
  const {f,screen}=await setup({age:30,height_cm:182.88,weight_kg:76.20351818});
  screen.option('Feet & inches').onPress();assert.equal(value(screen,'Height in feet'),'6');close(value(screen,'Additional height in inches'),0);
  screen.option('Stone & pounds').onPress();assert.equal(value(screen,'Weight in stone'),'12');close(value(screen,'Additional weight in pounds'),0);
  screen.option('Male').onPress();screen.button('Calculate BMR').onPress();assert.match(screen.text(),/Your BMR is 1760 kcal per day/);
  screen.option('Metres & cm').onPress();screen.option('Kilograms').onPress();
  assert.equal(value(screen,'Height in metres'),'1');assert.equal(value(screen,'Additional height in centimetres'),'82.88');close(value(screen,'Weight in kilograms'),76.20351818);
  noWrites(f);screen.blur();
});

test('Manual scenario changes and unit conversions stay local and survive a same-session refresh',async()=>{
  const original={age:30,height_cm:180,weight_kg:80};const {f,screen}=await setup(original);
  set(screen,'Age in years','40');set(screen,'Height in metres','2');set(screen,'Additional height in centimetres','5');set(screen,'Weight in kilograms','90');
  screen.option('Male').onPress();screen.button('Calculate BMR').onPress();assert.match(screen.text(),/Your BMR is 1986 kcal per day/);
  screen.option('Feet & inches').onPress();screen.option('Stone & pounds').onPress();screen.button('Calculate BMR').onPress();
  assert.match(screen.text(),/Your BMR is 1986 kcal per day/);
  screen.option('Metres & cm').onPress();screen.option('Kilograms').onPress();
  screen.appState('active');await flush();await flush();
  assert.equal(value(screen,'Age in years'),'40');close(value(screen,'Height in metres'),2);close(value(screen,'Additional height in centimetres'),5);close(value(screen,'Weight in kilograms'),90);
  assert.deepEqual({age:f.profile.age,height_cm:f.profile.height_cm,weight_kg:f.profile.weight_kg},original);
  noWrites(f);screen.blur();
});

test('A delayed Profile read fills untouched inputs without overwriting what the user typed',async()=>{
  const gate=deferred();const {f,screen}=await setup({},'web',f=>{f.handleProfileRequest=()=>gate.promise;});
  set(screen,'Age in years','44');set(screen,'Height in metres','2');
  gate.resolve(response(200,{profile:{id:f.user.id,age:30,height_cm:180,weight_kg:80}}));await flush();await flush();
  assert.deepEqual(labels.map(label=>value(screen,label)),['44','2','','80']);noWrites(f);screen.blur();
});

test('Units chosen while Profile loads are respected when the response arrives',async()=>{
  const gate=deferred();const {f,screen}=await setup({},'web',f=>{f.handleProfileRequest=()=>gate.promise;});
  screen.option('Feet & inches').onPress();screen.option('Stone & pounds').onPress();
  gate.resolve(response(200,{profile:{id:f.user.id,age:30,height_cm:182.88,weight_kg:76.20351818}}));await flush();await flush();
  assert.equal(value(screen,'Height in feet'),'6');close(value(screen,'Additional height in inches'),0);
  assert.equal(value(screen,'Weight in stone'),'12');close(value(screen,'Additional weight in pounds'),0);screen.blur();
});

test('A deliberately cleared field is not filled again by a later Profile refresh',async()=>{
  const {screen}=await setup({age:30,height_cm:180,weight_kg:80});set(screen,'Age in years','');
  screen.appState('active');await flush();await flush();assert.equal(value(screen,'Age in years'),'');screen.blur();
});

test('A response belonging to a different Profile cannot prefill any details',async()=>{
  const {screen}=await setup({},'web',f=>{f.handleProfileRequest=async()=>response(200,{profile:{id:'another-user',age:79,height_cm:279,weight_kg:179}});});
  assert.deepEqual(labels.map(label=>value(screen,label)),['','','','']);assert.match(screen.text(),/could not be loaded/);screen.blur();
});

test('An unavailable Profile service leaves the calculator usable for manual entry',async()=>{
  const {f,screen}=await setup({},'web',f=>{f.handleProfileRequest=async()=>response(503);});
  assert.match(screen.text(),/could not be loaded/);set(screen,'Age in years','30');set(screen,'Height in metres','1');set(screen,'Additional height in centimetres','80');set(screen,'Weight in kilograms','80');
  screen.option('Female').onPress();screen.button('Calculate BMR').onPress();assert.match(screen.text(),/Your BMR is 1614 kcal per day/);noWrites(f);screen.blur();
});

test('Switching accounts clears local overrides, selected gender and previous results',async()=>{
  const {f,screen}=await setup({age:30,height_cm:180,weight_kg:80});set(screen,'Age in years','99');screen.option('Male').onPress();screen.button('Calculate BMR').onPress();
  f.user={id:'replacement-user',email:'replacement@example.com'};f.profile={age:25,height_cm:160,weight_kg:60};
  await f.api.saveSession({...f.saved(),access_token:'replacement-token',user:f.user});screen.appState('active');await flush();await flush();
  assert.deepEqual(labels.map(label=>value(screen,label)),['25','1','60','60']);assert.equal(screen.option('Male').accessibilityState.selected,false);
  assert.doesNotMatch(screen.text(),/Your BMR is/);noWrites(f);screen.blur();
});

test('A delayed previous-account Profile response cannot overwrite the new account',async()=>{
  const gate=deferred();const {f,screen}=await setup({},'web',f=>{f.handleProfileRequest=()=>gate.promise;});const previous=f.user;
  f.user={id:'replacement-user',email:'replacement@example.com'};f.profile={age:null,height_cm:null,weight_kg:null};
  f.handleProfileRequest=async()=>response(200,{profile:{id:f.user.id,...f.profile}});
  await f.api.saveSession({...f.saved(),access_token:'replacement-token',user:f.user});screen.appState('active');await flush();await flush();
  gate.resolve(response(200,{profile:{id:previous.id,age:77,height_cm:277,weight_kg:177}}));await flush();await flush();
  assert.deepEqual(labels.map(label=>value(screen,label)),['','','','']);screen.blur();
});

for(const action of ['logout','expiry']) test(action+': stored Profile information disappears when the session ends',async()=>{
  const {f,screen}=await setup({age:30,height_cm:180,weight_kg:80});
  if(action==='logout')await f.api.clearSession();else await f.advance(60_000);
  await flush();assert.deepEqual(screen.routes,['/login']);assert.equal(field(screen,'Age in years'),undefined);
  assert.doesNotMatch(screen.text(),/Your BMR is/);screen.blur();
});

test('Repeated Profile 401 responses trigger only one auth recheck without a request loop',async()=>{
  const {f,screen}=await setup({},'web',f=>{f.handleProfileRequest=async()=>response(401);});await flush();await flush();
  assert.equal(f.profileRequests.length,2);assert.equal(f.requests.length,2);assert.match(screen.text(),/could not be loaded/);screen.blur();
});

test('Profile timeouts release loading and cancel the request even if transport never settles',async()=>{
  const {f,screen}=await setup({},'web',f=>{f.handleProfileRequest=()=>new Promise(()=>{});});
  await f.advance(10_000);assert.match(screen.text(),/could not be loaded/);assert.equal(f.profileRequests[0].signal.aborted,true);
  assert.deepEqual(labels.map(label=>value(screen,label)),['','','','']);screen.blur();
});

for (const [height,weight] of [[50,10],[300,500],[100,20]]) test('Unit rounding keeps supported boundary values calculable: '+height+' cm, '+weight+' kg',async()=>{
  const {screen}=await setup({age:30,height_cm:height,weight_kg:weight});
  screen.option('Male').onPress();screen.button('Calculate BMR').onPress();const result=screen.text().match(/Your BMR is \d+ kcal per day\./)[0];
  screen.option('Feet & inches').onPress();screen.option('Stone & pounds').onPress();screen.button('Calculate BMR').onPress();
  assert.ok(screen.text().includes(result));screen.blur();
});
