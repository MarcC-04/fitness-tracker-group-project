const { test, assert, load } = require('./helpers/frontend.cjs');
const theme = load('src/constants/theme.ts', {}, {});
const freshSession = () => load('src/lib/savingsDiscovery.ts', {}, {});
const OPEN = 'Open Spin Your Savings tab';
const COLLAPSE = 'Collapse Spin Your Savings tab';
const DISMISS = 'Dismiss Spin Your Savings suggestion';

function nodes(tree) {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  return tree && typeof tree === 'object' ? [tree, ...nodes(tree.props?.children)] : [];
}
function styleOf(node) {
  return Object.assign({}, ...[node.props.style].flat(Infinity).filter(Boolean));
}
function panel(store, platform = 'web', width = 1440, initiallyEditing = false, reduceMotion = false) {
  let state = [], cursor = 0, pending = [], notifications = 0;
  const events = new Map(), routes = [], animations = [], focusCalls = [], focusOptions = [];
  const reduced = { value: reduceMotion };
  const emit = (name, event = {}) => [...(events.get(name) ?? [])].forEach(callback => callback(event));
  function subscribe(name, callback) {
    if (!events.has(name)) events.set(name, new Set());
    events.get(name).add(callback);
    return () => { events.get(name)?.delete(callback); if (!events.get(name)?.size) events.delete(name); };
  }
  class Element {
    constructor(tag, editable = false) { this.tag = tag; this.isContentEditable = editable; }
    matches() { return ['input', 'textarea', 'select'].includes(this.tag); }
    contains(target) { while (target) { if (target === this) return true; target = target.parent; } return false; }
    focus(options) { document.activeElement = this; focusCalls.push(this.label); focusOptions.push(options); emit('focusin', { target: this }); }
  }
  const document = { activeElement: initiallyEditing ? new Element('input') : null,
    addEventListener: subscribe,
    removeEventListener(name, callback) { events.get(name)?.delete(callback); if (!events.get(name)?.size) events.delete(name); } };
  const hooks = {
    useState(initial) {
      const i = cursor++;
      if (!(i in state)) state[i] = typeof initial === 'function' ? initial() : initial;
      return [state[i], value => { state[i] = typeof value === 'function' ? value(state[i]) : value; }];
    },
    useRef(initial) {
      const i = cursor++; if (!(i in state)) state[i] = { current: initial }; return state[i];
    },
    useCallback(callback, deps) {
      const i = cursor++;
      if (!state[i] || deps.some((value, index) => value !== state[i].deps[index])) state[i] = { callback, deps };
      return state[i].callback;
    },
    useEffect(effect, deps = []) {
      const i = cursor++;
      if (!state[i] || deps.some((value, index) => value !== state[i].deps[index])) {
        const previous = state[i]; const next = { deps }; state[i] = next;
        pending.push(() => { previous?.cleanup?.(); next.cleanup = effect(); });
      }
    },
    useSyncExternalStore(subscribe, snapshot) {
      hooks.useEffect(() => subscribe(() => { notifications++; }), [subscribe]);
      return snapshot();
    },
  };
  const viewport = { width, height: 900, fontScale: 1 };
  const insets = { top: 0, bottom: 34, left: 0, right: 24 };
  const Component = load('src/components/SavingsDiscoveryFrame.tsx', {
    react: hooks,
    'react-native': { Platform: { OS: platform }, useWindowDimensions: () => viewport,
      Keyboard: { isVisible: () => initiallyEditing, addListener: (name, callback) => ({ remove: subscribe(name, callback) }) },
      Animated: { View: 'animated-view', Value: class {
        constructor(value) { this.value = value; }
        setValue(value) { this.value = value; }
        interpolate(config) { return { value: this.value, config }; }
      }, timing(value, config) {
        const animation = { config, start(callback) { animation.callback = callback; animations.push(animation); if (!config.duration) animation.finish(); },
          stop() { animation.callback?.({ finished: false }); },
          finish() { value.setValue(config.toValue); animation.callback?.({ finished: true }); } };
        return animation;
      } }, Easing: { out: value => value, cubic: value => value ** 3 },
      Pressable: 'press', Text: 'text', View: 'view', StyleSheet: { create: value => value } },
    'react-native-safe-area-context': { useSafeAreaInsets: () => insets },
    'expo-router': { useRouter: () => ({ navigate: value => routes.push(value) }) },
    '@expo/vector-icons': { Ionicons: 'icon' }, '../constants/theme': theme, '../lib/savingsDiscovery': store,
    '../hooks/useReducedMotion': { useReducedMotion: () => reduced.value },
  }, { document, HTMLElement: Element, Node: Element,
    setTimeout() { throw new Error('The widget must not schedule appearances.'); },
    fetch() { throw new Error('The discovery widget must not make requests.'); } }).default;
  const content = { type: 'content', props: { children: 'Original screen' } };
  const p = {
    viewport, insets, routes, events, Element, animations, focusCalls, focusOptions, reduced, emit,
    render(disabled = false) {
      cursor = 0;
      const tree = Component({ children: content, disabled });
      function assignRefs(node, parent) {
        if (Array.isArray(node)) return node.forEach(child => assignRefs(child, parent));
        if (!node || typeof node !== 'object') return;
        const element = node.props.ref?.current ?? new Element(node.type);
        element.parent = parent; element.label = node.props.accessibilityLabel ?? node.props.testID;
        if (node.props.ref) node.props.ref.current = element;
        assignRefs(node.props.children, element);
      }
      assignRefs(tree);
      const effects = pending; pending = []; effects.forEach(effect => effect());
      return tree;
    },
    nodes(disabled = false) { return nodes(p.render(disabled)); },
    button(label) { return p.nodes().find(node => node.props?.accessibilityLabel === label)?.props; },
    visible() { return p.nodes().some(node => node.props?.testID === 'savings-discovery-widget'); },
    expanded() { return p.nodes().some(node => node.props?.testID === 'savings-discovery-panel' && !node.props['aria-hidden']); },
    focus(tag, editable = false) { emit('focusin', { target: new Element(tag, editable) }); },
    blurTo(tag) { emit('focusout', { relatedTarget: tag ? new Element(tag) : null }); },
    notifications: () => notifications,
    dispose() { state.forEach(slot => slot?.cleanup?.()); },
    content,
  };
  p.render();
  return p;
}

test('Dismissal is shared, idempotent and resets in a fresh app runtime', () => {
  const store = freshSession();
  const home = panel(store), budget = panel(store);
  assert.ok(home.visible() && budget.visible());
  home.button(OPEN).onPress();
  assert.ok(home.expanded());
  home.button(DISMISS).onPress();
  assert.equal(home.visible(), false);
  assert.equal(budget.visible(), false);
  assert.equal(home.notifications(), 1);
  assert.equal(budget.notifications(), 1);
  store.dismissSavingsDiscovery();
  assert.equal(budget.notifications(), 1);
  home.dispose(); budget.dispose();
  const nextSession = panel(freshSession());
  assert.equal(nextSession.visible(), true);
  nextSession.dispose();
});

for (const platform of ['web', 'ios', 'android']) test(`${platform}: opening the tab is separate from navigating and a return starts collapsed`, () => {
  const store = freshSession(), home = panel(store, platform);
  assert.ok(home.nodes().includes(home.content));
  home.button(OPEN).onPress();
  assert.deepEqual(home.routes, []);
  assert.ok(home.expanded());
  home.button('Spin now').onPress();
  assert.deepEqual(home.routes, ['/treat-roulette']);
  home.dispose();
  const returned = panel(store, platform);
  assert.ok(returned.visible());
  assert.equal(returned.expanded(), false);
  assert.ok(returned.nodes().includes(returned.content));
  returned.dispose();
});

for (const platform of ['ios', 'android']) test(`${platform}: the native keyboard hides the widget and listeners are removed`, () => {
  const p = panel(freshSession(), platform);
  p.button(OPEN).onPress(); assert.ok(p.expanded());
  p.emit(platform === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow');
  assert.equal(p.visible(), false);
  p.emit('keyboardDidHide');
  assert.equal(p.visible(), true);
  assert.equal(p.expanded(), false);
  p.dispose(); assert.equal(p.events.size, 0);
  const editing = panel(freshSession(), platform, 390, true);
  assert.equal(editing.visible(), false); editing.dispose();
});

test('Web editing hides the widget without moving focus; moving between fields keeps it hidden', () => {
  const p = panel(freshSession());
  p.button(OPEN).onPress(); assert.ok(p.expanded());
  for (const tag of ['input', 'textarea', 'select']) {
    p.focus(tag); assert.equal(p.visible(), false);
    p.blurTo('input'); assert.equal(p.visible(), false);
    p.blurTo('button'); assert.equal(p.visible(), true);
    assert.equal(p.expanded(), false);
  }
  p.focus('div', true); assert.equal(p.visible(), false);
  p.blurTo(null); assert.equal(p.visible(), true);
  p.dispose(); assert.equal(p.events.size, 0);
  const editing = panel(freshSession(), 'web', 390, true);
  assert.equal(editing.visible(), false); editing.dispose();
});

for (const width of [1440, 390, 320]) test(`${width}px: a collapsed edge tab opens a bounded card with accessible controls`, () => {
  const p = panel(freshSession(), 'web', width);
  assert.equal(p.button(OPEN).accessibilityRole, 'button');
  assert.equal(p.button(OPEN).accessibilityState.expanded, false);
  assert.equal(p.button('Spin now'), undefined);
  assert.equal(p.animations.length, 0, 'No automatic entrance or expansion');
  const tabStyles = p.button(OPEN).style({ pressed: false }).flat().filter(Boolean);
  assert.ok(tabStyles.some(style => style.width >= 44 && style.minHeight >= 44));
  p.button(OPEN).onPress(); assert.ok(p.expanded());
  const text = p.nodes().filter(node => node.type === 'text').map(node => node.props.children).join(' ');
  assert.match(text, /Feeling lucky\?.*Spin Your Savings.*Spin now/);
  assert.equal(p.button(DISMISS).accessibilityRole, 'button');
  assert.equal(p.button(COLLAPSE).accessibilityRole, 'button');
  const card = p.nodes().find(node => node.props.testID === 'savings-discovery-panel');
  const geometry = card.props.style.flat().find(style => style.width);
  assert.ok(geometry.width + geometry.right <= width);
  const open = p.nodes(true).find(node => node.props?.accessibilityLabel === OPEN).props;
  assert.equal(open.disabled, true);
  p.viewport.height = 400; assert.equal(p.visible(), false);
  p.dispose();
});

for (const width of [320, 390, 1440]) test(`${width}px: the collapsed widget reserves no content strip and has only a tab-sized dock`, () => {
  const p = panel(freshSession(), 'web', width);
  for (const rightInset of [0, 24]) {
    p.insets.right = rightInset;
    const tree = p.render();
    const children = tree.props.children.filter(child => child && typeof child === 'object');
    const inFlow = children.filter(child => styleOf(child).position !== 'absolute');
    assert.deepEqual(Array.from(inFlow, child => child.props.testID), ['savings-discovery-content'],
      'Only screen content may occupy layout space; the widget must not reserve a full-width footer');
    const dock = children.find(child => child.props.testID === 'savings-discovery-widget');
    const geometry = styleOf(dock);
    assert.equal(geometry.right, rightInset, 'Keep the right safe area outside the tab hitbox');
    assert.equal(geometry.bottom, theme.spacing.sm, 'The frame ends above the navigator tab bar');
    assert.equal(geometry.left, undefined, 'Do not stretch the dock across the screen');
    assert.ok(!geometry.backgroundColor || geometry.backgroundColor === 'transparent');
    for (const prop of ['padding', 'paddingRight', 'paddingVertical', 'paddingHorizontal', 'paddingTop', 'paddingBottom']) {
      assert.equal(geometry[prop] ?? 0, 0, `${prop} must not enlarge the collapsed dock`);
    }
    assert.equal(dock.props.pointerEvents, 'box-none');
    assert.equal(dock.props.children.props.accessibilityLabel, OPEN);
    const tab = Object.assign({}, ...p.button(OPEN).style({ pressed: false }).flat().filter(Boolean));
    assert.ok(geometry.width === undefined || geometry.width <= tab.width, 'The dock must fit the visible tab');
    assert.ok(tab.width >= 44 && tab.width + geometry.right <= width);
    assert.ok(tab.minHeight >= 44);
    assert.equal(styleOf(tree).overflow, 'hidden', 'Clip the sliding card without page overflow');
    assert.equal(p.button('Spin now'), undefined);
  }
  p.dispose();
});

for (const width of [320, 390, 1440]) test(`${width}px: collapsed and closing widgets leave content interactions and keyboard focus clear`, () => {
  const p = panel(freshSession(), 'web', width);
  const content = () => p.nodes().find(node => node.props.testID === 'savings-discovery-content').props;
  assert.equal(content().onTouchStart, undefined);
  assert.equal(p.events.has('pointerdown'), false);
  assert.equal(p.events.has('keydown'), false);
  p.button(OPEN).onPress(); assert.ok(p.expanded());
  p.animations.at(-1).finish();
  p.emit('pointerdown', { target: new p.Element('button'),
    preventDefault() { assert.fail('Outside clicks must reach their underlying control'); },
    stopPropagation() { assert.fail('Outside clicks must continue propagating'); } });
  assert.equal(p.expanded(), false);
  assert.equal(content().onTouchStart, undefined);
  assert.equal(p.events.has('pointerdown'), false);
  assert.equal(p.events.has('keydown'), false);
  const closing = p.nodes().find(node => node.props.testID === 'savings-discovery-panel');
  assert.equal(closing.props.pointerEvents, 'none', 'The animating closed card must not capture taps');
  assert.equal(closing.props['aria-hidden'], true);
  for (const button of nodes(closing).filter(node => node.type === 'press')) {
    assert.equal(button.props.focusable, false, 'Closing card actions must leave keyboard navigation');
  }
  assert.equal(p.button(OPEN).pointerEvents, 'auto');
  assert.equal(p.button(OPEN).focusable, true);
  p.animations.at(-1).finish();
  assert.equal(p.nodes().some(node => node.props.testID === 'savings-discovery-panel'), false);
  p.dispose();
});

test('Explicit collapse and Escape return focus; outside pointer and native touches close without stealing focus', () => {
  const p = panel(freshSession());
  p.button(OPEN).onPress(); assert.ok(p.expanded());
  assert.equal(p.focusCalls.at(-1), 'Spin now');
  assert.equal(p.focusOptions.at(-1).preventScroll, true);
  p.button(COLLAPSE).onPress(); assert.equal(p.expanded(), false);
  assert.equal(p.focusCalls.at(-1), OPEN);
  assert.equal(p.focusOptions.at(-1).preventScroll, true);
  p.animations.at(-1).finish();
  assert.equal(p.nodes().some(node => node.props.testID === 'savings-discovery-panel'), false);
  p.button(OPEN).onPress(); assert.ok(p.expanded());
  let prevented = false;
  p.emit('keydown', { key: 'Escape', preventDefault() { prevented = true; } });
  assert.equal(p.expanded(), false); assert.ok(prevented);
  assert.equal(p.focusCalls.at(-1), OPEN);
  p.button(OPEN).onPress(); assert.ok(p.expanded());
  const count = p.focusCalls.length;
  p.emit('pointerdown', { target: new p.Element('button') });
  assert.equal(p.expanded(), false); assert.equal(p.focusCalls.length, count);
  p.dispose(); assert.equal(p.events.size, 0);
  const native = panel(freshSession(), 'android');
  native.button(OPEN).onPress(); assert.ok(native.expanded());
  native.nodes().find(node => node.props.testID === 'savings-discovery-content').props.onTouchStart();
  assert.equal(native.expanded(), false); assert.deepEqual(native.routes, []); native.dispose();
});

test('Slide animation is user initiated, reduced motion is instant and interrupted closing cannot hide a reopened card', () => {
  const p = panel(freshSession());
  assert.equal(p.animations.length, 0);
  p.button(OPEN).onPress(); assert.ok(p.expanded());
  assert.equal(p.animations.at(-1).config.duration, 220);
  p.animations.at(-1).finish();
  p.button(COLLAPSE).onPress(); assert.equal(p.expanded(), false);
  const closing = p.animations.at(-1);
  assert.equal(closing.config.toValue, 0);
  p.button(OPEN).onPress(); assert.ok(p.expanded());
  closing.finish(); assert.ok(p.expanded());
  p.reduced.value = true; p.render();
  assert.equal(p.animations.at(-1).config.duration, 0);
  p.button(COLLAPSE).onPress(); assert.equal(p.expanded(), false);
  p.dispose();
});
