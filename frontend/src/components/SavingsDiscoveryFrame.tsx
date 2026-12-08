import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Animated, Easing, Keyboard, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { colors, radii, spacing, typography } from '../constants/theme';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { dismissSavingsDiscovery, isSavingsDiscoveryDismissed, savingsDiscoveryServerSnapshot,
  subscribeToSavingsDiscovery } from '../lib/savingsDiscovery';

const gold = '#e8c66a';

function isEditing(target: EventTarget | null) {
  return target instanceof HTMLElement && (target.matches('input, textarea, select') || target.isContentEditable);
}

// Used only inside the authenticated Dashboard and Budget screens.
export default function SavingsDiscoveryFrame({ children, disabled = false }: { children: ReactNode; disabled?: boolean }) {
  const router = useRouter();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const panelWidth = Math.min(288, width - insets.left - insets.right - spacing.lg);
  const reducedMotion = useReducedMotion();
  const dismissed = useSyncExternalStore(subscribeToSavingsDiscovery, isSavingsDiscoveryDismissed, savingsDiscoveryServerSnapshot);
  const [keyboardVisible, setKeyboardVisible] = useState(() => Platform.OS === 'web'
    ? typeof document !== 'undefined' && isEditing(document.activeElement) : Keyboard.isVisible());
  const [focused, setFocused] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [panelMounted, setPanelMounted] = useState(false);
  const [reveal] = useState(() => new Animated.Value(0));
  const desiredOpen = useRef(false);
  const returnFocus = useRef(false);
  const enterPanel = useRef(false);
  const triggerRef = useRef<View>(null);
  const panelRef = useRef<View>(null);
  const spinRef = useRef<View>(null);
  const visible = !dismissed && !keyboardVisible && height >= 450;

  const collapse = useCallback((restoreFocus = false) => {
    desiredOpen.current = false;
    enterPanel.current = false;
    returnFocus.current = restoreFocus;
    setExpanded(false);
  }, []);

  function expand() {
    if (disabled || !visible) return;
    desiredOpen.current = true;
    returnFocus.current = false;
    enterPanel.current = true;
    if (!panelMounted) reveal.setValue(0);
    setPanelMounted(true);
    setExpanded(true);
  }

  useEffect(() => {
    if (Platform.OS === 'web') {
      const onFocus = (event: FocusEvent) => {
        const editing = isEditing(event.target);
        if (editing) collapse();
        setKeyboardVisible(editing);
      };
      const onBlur = (event: FocusEvent) => setKeyboardVisible(isEditing(event.relatedTarget));
      document.addEventListener('focusin', onFocus);
      document.addEventListener('focusout', onBlur);
      return () => {
        document.removeEventListener('focusin', onFocus);
        document.removeEventListener('focusout', onBlur);
      };
    }
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => {
      collapse();
      setKeyboardVisible(true);
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardVisible(false));
    return () => { show.remove(); hide.remove(); };
  }, [collapse]);

  useEffect(() => {
    if (!visible) { reveal.setValue(0); return; }
    if (!panelMounted) return;
    const animation = Animated.timing(reveal, {
      toValue: expanded ? 1 : 0, duration: reducedMotion ? 0 : 220,
      easing: Easing.out(Easing.cubic), useNativeDriver: Platform.OS !== 'web', isInteraction: false,
    });
    animation.start(({ finished }) => {
      if (finished && !desiredOpen.current) setPanelMounted(false);
    });
    return () => animation.stop();
  }, [expanded, panelMounted, reducedMotion, reveal, visible]);

  useEffect(() => {
    if (Platform.OS !== 'web' || !visible) return;
    if (expanded && enterPanel.current) {
      enterPanel.current = false;
      // Focusing an offscreen action must not scroll the frame ahead of its slide.
      (spinRef.current as unknown as HTMLElement | null)?.focus({ preventScroll: true });
    } else if (!expanded && returnFocus.current) {
      returnFocus.current = false;
      (triggerRef.current as unknown as HTMLElement | null)?.focus({ preventScroll: true });
    }
  }, [expanded, visible]);

  useEffect(() => {
    if (Platform.OS !== 'web' || !expanded) return;
    const outside = (event: Event) => {
      const target = event.target;
      const panel = panelRef.current as unknown as HTMLElement | null;
      const trigger = triggerRef.current as unknown as HTMLElement | null;
      if (target instanceof Node && !panel?.contains(target) && !trigger?.contains(target)) collapse();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); collapse(true); }
    };
    // Let outside clicks continue to the underlying control; this is not a modal.
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [expanded, collapse]);

  return <View style={styles.screen}>
    <View testID="savings-discovery-content" style={styles.content}
      onTouchStart={expanded ? () => collapse() : undefined}>{children}</View>
    {/* Reserve room for the edge tab so it never covers content or the tab bar. */}
    {visible ? <View testID="savings-discovery-widget" pointerEvents="box-none" style={[styles.dock, { paddingRight: insets.right }]}>
      <Pressable ref={triggerRef} accessibilityRole="button" accessibilityLabel="Open Spin Your Savings tab"
        accessibilityHint="Expand the savings shortcut."
        accessibilityState={{ expanded, disabled }} aria-expanded={expanded}
        accessible={!expanded} accessibilityElementsHidden={expanded} aria-hidden={expanded}
        importantForAccessibility={expanded ? 'no-hide-descendants' : 'auto'}
        focusable={!expanded} pointerEvents={expanded ? 'none' : 'auto'} disabled={disabled}
        onPress={expand} onFocus={() => setFocused('open')} onBlur={() => setFocused('')}
        style={({ pressed }) => [styles.tab, expanded && styles.invisible, (pressed || disabled) && styles.dimmed,
          focused === 'open' && styles.tabFocused]}>
        <Ionicons name="chevron-back" size={12} color={gold} accessible={false} />
        <Ionicons name="gift-outline" size={24} color={gold} accessible={false} />
      </Pressable>
    </View> : null}
    {visible && panelMounted ? <Animated.View ref={panelRef} testID="savings-discovery-panel"
      accessibilityElementsHidden={!expanded} importantForAccessibility={expanded ? 'auto' : 'no-hide-descendants'}
      aria-hidden={!expanded} pointerEvents={expanded ? 'auto' : 'none'}
      style={[styles.panel, { right: insets.right, width: panelWidth,
        transform: [{ translateX: reveal.interpolate({ inputRange: [0, 1], outputRange: [panelWidth + insets.right + 8, 0] }) }] }]}>
      <View style={styles.heading}>
        <View style={styles.gift} accessible={false}><Ionicons name="gift-outline" size={24} color={gold} /></View>
        <View style={styles.copy}><Text accessibilityRole="header" style={styles.title}>Feeling lucky?</Text>
          <Text style={styles.subtitle}>Spin Your Savings</Text></View>
        <Pressable accessibilityRole="button" accessibilityLabel="Collapse Spin Your Savings tab" focusable={expanded}
          onPress={() => collapse(true)} onFocus={() => setFocused('collapse')} onBlur={() => setFocused('')}
          style={({ pressed }) => [styles.control, pressed && styles.dimmed, focused === 'collapse' && styles.focused]}>
          <Ionicons name="chevron-forward" size={20} color={gold} accessible={false} />
        </Pressable>
      </View>
      <Pressable ref={spinRef} accessibilityRole="button" accessibilityLabel="Spin now" focusable={expanded}
        accessibilityState={{ disabled }} disabled={disabled || !expanded}
        onPress={() => { collapse(); router.navigate('/treat-roulette'); }}
        onFocus={() => setFocused('spin')} onBlur={() => setFocused('')}
        style={({ pressed }) => [styles.spin, (pressed || disabled) && styles.dimmed, focused === 'spin' && styles.spinFocused]}>
        <Ionicons name="refresh-outline" size={18} color={colors.navy} accessible={false} />
        <Text style={styles.spinText}>Spin now</Text>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="Dismiss Spin Your Savings suggestion" focusable={expanded}
        onPress={() => { collapse(); dismissSavingsDiscovery(); }}
        onFocus={() => setFocused('dismiss')} onBlur={() => setFocused('')}
        style={({ pressed }) => [styles.dismiss, pressed && styles.dimmed, focused === 'dismiss' && styles.focused]}>
        <Text style={styles.dismissText}>Hide for this session</Text>
      </Pressable>
    </Animated.View> : null}
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, minHeight: 0, backgroundColor: colors.background, overflow: 'hidden' },
  content: { flex: 1, minHeight: 0 },
  dock: { alignItems: 'flex-end', paddingVertical: spacing.sm },
  tab: { width: 60, minHeight: 52, flexDirection: 'row', gap: 2, alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.navy, borderTopLeftRadius: radii.card, borderBottomLeftRadius: radii.card,
    borderWidth: 2, borderRightWidth: 0, borderColor: gold },
  invisible: { opacity: 0 },
  tabFocused: { borderColor: colors.onDark, backgroundColor: colors.navySurface },
  panel: { position: 'absolute', bottom: spacing.sm, padding: spacing.md, gap: spacing.sm, zIndex: 10,
    backgroundColor: colors.navy, borderTopLeftRadius: radii.card, borderBottomLeftRadius: radii.card,
    borderWidth: 1, borderRightWidth: 0, borderColor: gold,
    boxShadow: '0 4px 14px rgba(16, 36, 61, 0.18)' },
  heading: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  gift: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.navySurface, borderRadius: radii.control },
  copy: { gap: 2, flex: 1, minWidth: 0 },
  title: { fontSize: 16, lineHeight: 22, fontWeight: '700', color: colors.onDark },
  subtitle: { ...typography.caption, color: gold },
  control: { width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: radii.control,
    borderWidth: 2, borderColor: 'transparent' },
  spin: { minHeight: 44, padding: spacing.sm, flexDirection: 'row', gap: spacing.sm, alignItems: 'center', justifyContent: 'center',
    backgroundColor: gold, borderRadius: radii.control, borderWidth: 2, borderColor: gold },
  spinText: { fontSize: 16, fontWeight: '700', color: colors.navy },
  spinFocused: { borderColor: colors.onDark },
  dismiss: { minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: radii.control,
    borderWidth: 2, borderColor: 'transparent' },
  focused: { borderColor: gold },
  dismissText: { ...typography.caption, color: colors.onDarkMuted },
  dimmed: { opacity: 0.65 },
});
