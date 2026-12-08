const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

// Exercise the actual TS/TSX with in-memory storage, HTTP, clock and lifecycle adapters.
// No native runtime, accounts, environment files or external requests are used.
const compiled = new Map();
const theme = load('src/constants/theme.ts', {}, {});
const Button = () => null;
const TextField = () => null;
function load(file, dependencies, globals) {
  if (!compiled.has(file)) {
    const source = fs.readFileSync(path.join(__dirname, '..', '..', file), 'utf8');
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
        // Tab navigation: go to the existing screen instead of adding a duplicate
    navigate(value) {
      routes.push(value);
      const index = stack.lastIndexOf(value);
      if (index === -1) stack.splice(stack.length - 1, 1, value);
      else stack.splice(index + 1);
    },
    canGoBack() { return stack.length > 1; },
    back() { if (stack.length > 1) stack.pop(); },
  };
}
function fixture(platform = 'web') {
  const f = { now: 2_000_000_000_000, raw: null, removed: 0, requests: [], profileRequests: [], workoutRequests: [], templateRequests: [], budgetRequests: [], foodRequests: [], streakRequests: [], progressRequests: [], viewport: { width: 1100, height: 800, fontScale: 1 }, allRequests: [], timers: new Map(),
    failRead: false, failWrite: false, failRemove: false };
  let nextTimer = 0;
  class Clock extends Date { static now() { return f.now; } }
  const globals = {
    Date: Clock,
    Math: Object.assign(Object.create(Math), { random: () => f.random ?? 0 }),
    setTimeout(fn, delay) { const id = ++nextTimer; f.timers.set(id, { fn, at: f.now + delay }); return id; },
    clearTimeout(id) { f.timers.delete(id); },
    fetch: async (url, options) => {
      const call = { url, ...options };
      f.allRequests.push(call);
      // Existing auth regressions count auth requests; profile traffic has its own log.
      if (url.endsWith('/api/chat')) return f.handleChatRequest(url, options);
      if (url.endsWith('/api/profile')) {
        f.profileRequests.push(call);
        return f.handleProfileRequest(url, options);
      }
      if (url.endsWith('/api/workouts/progress')) {
        f.progressRequests.push(call);
        return f.handleProgressRequest(url, options);
      }
      if (url.includes('/api/workouts')) {
        f.workoutRequests.push(call);
        return f.handleWorkoutRequest(url, options);
      }
      if (url.includes('/api/workout-templates')) {
        f.templateRequests.push(call);
        return f.handleTemplateRequest(url, options);
      }
      if (url.includes('/api/food-purchases')) {
        f.budgetRequests.push(call);
        return f.handleBudgetRequest(url, options);
      }
      if (url.includes('/api/food-logs/streaks?')) {
        f.streakRequests.push(call);
        return f.handleStreakRequest(url, options);
      }
      if (url.includes('/api/foods') || url.includes('/api/food-logs')) {
        f.foodRequests.push(call);
        return f.handleFoodRequest(url, options);
      }
      f.requests.push(call);
      return f.handleRequest(url, options);
    },
  };
  f.reducedMotion = true; f.animations = []; f.announcements = [];
  f.user = { id: 'verified-id', email: 'verified@example.com' };
  f.saved = () => ({ access_token: 'synthetic-token', expires_at: f.now / 1000 + 60,
    user: { id: 'cached-id', email: 'cached@example.com' } });
  f.handleRequest = async () => response(200, { user: f.user });
  f.handleChatRequest = async () => { throw new Error('Configure a mocked coach response.'); };
  f.handleBudgetRequest = async () => { throw new Error('Configure a mocked budget response.'); };
  f.handleFoodRequest = async () => { throw new Error('Configure a mocked food response.'); };
  f.handleStreakRequest = async () => response(200, { currentStreak: 0, longestStreak: 0, loggedToday: false });
  f.handleWorkoutRequest = async () => response(200, { workouts: [] });
  f.handleProgressRequest = async () => response(200, { completed_workouts: [], exercises: [] });
  f.handleTemplateRequest = async () => response(200, { templates: [], offset: 0, limit: 50 });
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
  const authRequest = load('src/lib/authRequest.ts', {}, globals);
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
  f.screen = (file = 'profile', router = createRouter([file === 'index' ? '/' : '/' + file]), initialParams = {}) => {
    let state = [], cursor = 0, focus, cleanup, listener, runningFocus, focused = false, effects = [];
    const routes = router.routes;
    let driver, renderPending = false, params = initialParams;
    function scheduleRender() {
      if (renderPending) return;
      renderPending = true;
      queueMicrotask(() => { renderPending = false; driver?.render(); });
    }
    const screenRouter = { ...router, navigate(value) {
      router.navigate(value);
      if (value && typeof value === 'object' && value.pathname === '/workouts') {
        params = value.params ?? {}; scheduleRender();
      }
    }, replace(value) {
      router.replace(value);
      if (value === '/workouts') { params = {}; scheduleRender(); }
      else if (value && typeof value === 'object' && ['/workouts', '/budget', '/food-log'].includes(value.pathname)) {
        params = value.params ?? {}; scheduleRender();
      }
    } };
    const hooks = {
      useState(initial) { const i = cursor++; if (!(i in state)) state[i] = typeof initial === 'function' ? initial() : initial;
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
      useLayoutEffect(fn, deps) { return hooks.useEffect(fn, deps); },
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
      AccessibilityInfo: {
        isReduceMotionEnabled: async () => f.reducedMotion,
        addEventListener(event, fn) { assert.equal(event, 'reduceMotionChanged'); f.motionChanged = fn;
          return { remove() { f.motionChanged = undefined; } }; },
        announceForAccessibility: value => f.announcements.push(value),
      },
      Easing: { out: fn => fn, cubic: value => value * value * value },
      Animated: { View: 'animated-view', Value: class {
        constructor(value) { this.value = value; }
        setValue(value) { this.value = value; }
        interpolate(config) { return { value: this.value, config }; }
      }, timing(value, config) {
        const animation = { config, value, start(callback) { animation.callback = callback; f.animations.push(animation); },
          stop() { animation.callback?.({ finished: false }); },
          finish() { value.setValue(config.toValue); animation.callback?.({ finished: true }); } };
        return animation;
      } },
      Platform: { OS: platform }, ActivityIndicator: 'spinner', KeyboardAvoidingView: 'keyboard-avoiding', useWindowDimensions: () => f.viewport,
      Pressable: 'press', TouchableOpacity: 'press', TextInput: 'input', FlatList: ({ data, renderItem }) => data.map(item => renderItem({ item })), ScrollView: 'scroll', Text: 'text', View: 'view', StyleSheet: { create: x => x } };
    const routing = { useRouter: () => screenRouter, useLocalSearchParams: () => params, useFocusEffect(fn) { focus = fn; }, Link: 'link', Stack: { Screen: () => null } };
    const authentication = load('src/hooks/useAuthenticatedSession.ts', {
      react: hooks, 'react-native': native, 'expo-router': routing, '../lib/session': f.api,
      '../lib/authRequest': authRequest,
    }, globals);
    const profileHook = load('src/hooks/useProfile.ts', {
      react: hooks, '../lib/session': f.api,
    }, globals);
    const workoutApi = load('src/lib/workouts.ts', { './session': f.api }, globals);
    const workoutHook = load('src/hooks/useWorkouts.ts', {
      react: hooks, '../lib/session': f.api, '../lib/workouts': workoutApi,
    }, globals);
    const budgetApi = load('src/lib/budget.ts', { './session': f.api }, globals);
    f.budgetApi = budgetApi;
    const progressApi = load('src/lib/workoutProgress.ts', { './workouts': workoutApi, './budget': budgetApi }, globals);
    f.progressApi = progressApi;
    const progressHook = load('src/hooks/useWorkoutProgress.ts', {
      react: hooks, '../lib/session': f.api, '../lib/workouts': workoutApi,
      '../lib/workoutProgress': progressApi, '../lib/budget': budgetApi,
    }, globals);
    const progressCharts = load('src/components/WorkoutProgressCharts.tsx', {
      'react-native': native, '../constants/theme': theme,
      '../lib/workoutProgress': progressApi, '../lib/budget': budgetApi,
    }, globals);
    const budgetHook = load('src/hooks/useFoodBudget.ts', {
      react: hooks, '../lib/session': f.api, '../lib/budget': budgetApi,
    }, globals);
    const BudgetOverview = load('src/components/BudgetOverview.tsx', {
      'react-native': native, '../constants/theme': theme, '../lib/budget': budgetApi,
    }, globals).default;
    const SessionStatus = load('src/components/SessionStatus.tsx', {
      'react-native': native, './Button': Button, '../constants/theme': theme,
    }, globals).default;
    const IconBadge = load('src/components/IconBadge.tsx', {
      'react-native': native, '@expo/vector-icons': { Ionicons: 'icon' }, '../constants/theme': theme,
    }, globals).default;
    const AuthLayout = load('src/components/AuthLayout.tsx', {
      'react-native': native, './IconBadge': IconBadge, '../constants/theme': theme,
    }, globals).default;
    const WorkoutTemplates = load('src/components/WorkoutTemplates.tsx', {
      'react-native': native, './Button': Button, './IconBadge': IconBadge, '../constants/theme': theme,
    }, globals).default;
    const WorkoutStrengthPanel = load('src/components/WorkoutStrengthPanel.tsx', {
      'react-native': native, './Button': Button, './WorkoutProgressCharts': progressCharts,
      '../constants/theme': theme, '../lib/workoutProgress': progressApi,
    }, globals).default;
    f.workoutApi = workoutApi;
    const dashboardApi = load('src/lib/dashboard.ts', {
      '../hooks/useProfile': profileHook, './budget': budgetApi,
    }, globals);
    f.dashboardApi = dashboardApi;
    const foodLogApi = load('src/lib/foodLog.ts', { './budget': budgetApi, './session': f.api }, globals);
    f.foodLogApi = foodLogApi;
    const dashboardHook = load('src/hooks/useDashboardData.ts', {
      react: hooks, '../lib/budget': budgetApi, '../lib/dashboard': dashboardApi,
      '../lib/session': f.api, '../lib/foodLog': foodLogApi, './useWorkouts': workoutHook,
    }, globals);
    const foodLogHook = load('src/hooks/useFoodLog.ts', {
      react: hooks, '../lib/session': f.api, '../lib/foodLog': foodLogApi,
    }, globals);
    const treatApi = load('src/lib/treatRoulette.ts', { './budget': budgetApi }, globals);
    f.treatApi = treatApi;
    const treatBudget = load('src/hooks/useTreatBudget.ts', {
      react: hooks, '../lib/session': f.api, '../lib/budget': budgetApi,
    }, globals);
    const motion = load('src/hooks/useReducedMotion.ts', { react: hooks, 'react-native': native }, globals);
    const TreatWheel = load('src/components/TreatWheel.tsx', {
      'react-native': native, '../lib/treatRoulette': treatApi, '../constants/theme': theme,
    }, globals).default;
    const bmrProfile = load('src/hooks/useBmrProfile.ts', {
      react: hooks, '../lib/session': f.api,
    }, globals);
    const coach = load('src/lib/coach.ts', {}, globals);
    const Screen = load(`src/app/${file}.tsx`, {
      '../lib/coach': coach, '../hooks/useBmrProfile': bmrProfile,
      '../lib/treatRoulette': treatApi, '../hooks/useTreatBudget': treatBudget,
      '../hooks/useReducedMotion': motion, '../components/TreatWheel': TreatWheel,
      react: hooks, 'react-native': native, 'expo-router': routing,
      'expo-symbols': { SymbolView: 'symbol' },
      '../lib/dashboard': dashboardApi, '../hooks/useDashboardData': dashboardHook,
      '../components/Button': Button, '../components/IconButton': Button, '../components/TextField': TextField,
      '../components/SessionStatus': SessionStatus, '../components/BudgetOverview': BudgetOverview,
      '../components/SavingsDiscoveryFrame': ({ children }) => children,
      '../components/AuthLayout': AuthLayout, '../components/WorkoutTemplates': WorkoutTemplates, '../components/IconBadge': IconBadge,
      '../lib/workouts': workoutApi,
      '../lib/budget': budgetApi, '../hooks/useFoodBudget': budgetHook,
      '../lib/foodLog': foodLogApi, '../hooks/useFoodLog': foodLogHook,
      '../constants/theme': theme, '../lib/session': f.api,
      '../lib/authRequest': authRequest,
      '../hooks/useAuthenticatedSession': authentication,
      '../hooks/useProfile': profileHook,
      '../hooks/useWorkouts': workoutHook,
      '../hooks/useWorkoutProgress': progressHook, '../lib/workoutProgress': progressApi,
      '../components/WorkoutProgressCharts': progressCharts,
      '../components/WorkoutStrengthPanel': WorkoutStrengthPanel,
    }, globals).default;
    // Keep navy component adapters and main's actual-route/back-navigation inspection.
    const TestTabs = () => null; TestTabs.Screen = () => null;
    const RootLayout = load('src/app/_layout.tsx', {
      'react-native': native, 'expo-router': { Tabs: TestTabs, router: screenRouter },
      'expo-router/head': () => null,
      '@expo/vector-icons': { Ionicons: 'icon' }, '../constants/theme': theme,
    }, globals).default;
    const rootNavigator = () => RootLayout().props.children.find(node => node.type === TestTabs);
    const routeDefinitions = () => rootNavigator().props.children.filter(node => node?.props?.name);
    const configuredTabs = () => routeDefinitions().filter(node => node.props.options?.href !== null);
    driver = {
      navigatorOptions() { return rootNavigator().props; },
      routeOptions(name) { return { ...rootNavigator().props.screenOptions, ...routeDefinitions().find(node => node.props.name === name)?.props.options }; },
      tabs() { return configuredTabs().map(node => ({ name: node.props.name, title: node.props.options.title })); },
      tabListeners(title, navigation) {
        const tab = configuredTabs().find(node => node.props.options.title === title);
        assert.ok(tab, `Missing tab ${title}`);
        return typeof tab.props.listeners === 'function' ? tab.props.listeners({ navigation }) : tab.props.listeners;
      },
      tab(title) { const tab = configuredTabs().find(node => node.props.options.title === title);
        assert.ok(tab, `Missing tab ${title}`);
        return { disabled: false, onPress: () => {
          let prevented = false;
          const listeners = typeof tab.props.listeners === 'function' ? tab.props.listeners({
            navigation: { navigate: (name, nextParams) => screenRouter.navigate({ pathname: '/' + name, params: nextParams }) },
          }) : tab.props.listeners;
          listeners?.tabPress?.({ preventDefault() { prevented = true; } });
          if (!prevented) screenRouter.navigate('/' + tab.props.name);
        } }; },

      routes, router: screenRouter,
      params: () => params,
      setParams(value) { params = value; scheduleRender(); },
      nodes() { return nodes(driver.render()); },
      buttons() { return nodes(driver.render()).filter(n => n.type === Button).map(n => n.props); },
      render() {
        cursor = 0; const tree = Screen();
        if (focused && focus !== runningFocus) { cleanup?.(); runningFocus = focus; cleanup = focus(); }
        const pendingEffects = effects; effects = []; pendingEffects.forEach(run => run());
        return tree;
      },
      focus() { focused = true; cleanup?.(); runningFocus = focus; cleanup = focus(); },
      blur() { focused = false; cleanup?.(); cleanup = undefined; driver.render(); },
      appState(value) { listener?.(value); },
      button(title) { const button = nodes(driver.render()).find(n => (n.type === Button && (n.props.title === title || n.props.accessibilityLabel === title)) ||
          (n.type === 'press' && n.props.accessibilityRole === 'button' && n.props.accessibilityLabel === title));
        assert.ok(button, `Missing button ${title}`); return button.props; },
      field(label) {
        const node = nodes(driver.render()).find(n => n.type === TextField && (n.props.accessibilityLabel ?? n.props.label) === label);
        assert.ok(node, 'Missing field ' + label); return node.props;
      },
      option(value) {
        const node = nodes(driver.render()).find(n => n.type === 'press' && (text(n) === value || n.props.accessibilityLabel === value));
        assert.ok(node, 'Missing option ' + value); return node.props;
      },
      fill(email = 'test@example.com') { for (const node of nodes(driver.render()).filter(n => n.type === TextField)) {
        node.props.onChangeText(node.props.label === 'Email' ? email : 'password123'); } },
      text() { return text(driver.render()); },
    };
    driver.render();
    return driver;
  };
  f.restore = async (file = 'profile', router, params) => { const screen = f.screen(file, router, params); screen.focus(); await flush(); return screen; };
  return f;
}

module.exports = { test, assert, fixture, response, deferred, flush, createRouter, load };
