const { test, assert, load } = require('./helpers/frontend.cjs');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const helmet = require('expo-router/vendor/react-helmet-async/lib');

const { Head } = load('node_modules/expo-router/build/head/ExpoHead.js', {
  '../../vendor/react-helmet-async/lib': helmet,
  '../useIsFocused': { useIsFocused: () => true },
}, {});
const Tabs = () => null;
Tabs.Screen = () => null;
const RootLayout = load('src/app/_layout.tsx', {
  'expo-router': { Tabs, router: {} },
  'expo-router/head': Head,
  'react-native': { Pressable: () => null, Text: () => null, useWindowDimensions: () => ({ width: 1440, height: 900, fontScale: 1 }) },
  '@expo/vector-icons': { Ionicons: () => null },
  '../constants/theme': { colors: {} },
}, {}).default;

test('Root title is available in static HTML and updates the live document', (t) => {
  const context = {};
  renderToStaticMarkup(React.createElement(helmet.HelmetProvider, { context }, React.createElement(RootLayout)));
  assert.match(context.helmet.title.toString(), />GetFitGetRich<\/title>/);

  // Exercise the installed metadata library's client commit, starting with the
  // empty title that causes the browser to display the URL as the tab label.
  const saved = new Map(['document', 'requestAnimationFrame', 'cancelAnimationFrame'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const canUseDOM = helmet.HelmetProvider.canUseDOM;
  t.after(() => {
    helmet.HelmetProvider.canUseDOM = canUseDOM;
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  const attributes = () => ({ getAttribute: () => null, setAttribute() {}, removeAttribute() {} });
  const elements = { html: attributes(), body: attributes(), title: attributes() };
  const frames = [];
  globalThis.document = {
    title: '',
    head: { querySelectorAll: () => [] },
    getElementsByTagName: name => [elements[name]],
  };
  globalThis.requestAnimationFrame = callback => frames.push(callback);
  globalThis.cancelAnimationFrame = () => {};
  helmet.HelmetProvider.canUseDOM = true;
  renderToStaticMarkup(React.createElement(helmet.HelmetProvider, {}, React.createElement(RootLayout)));
  frames.forEach(callback => callback());
  assert.equal(document.title, 'GetFitGetRich');
});
