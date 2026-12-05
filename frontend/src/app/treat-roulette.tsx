import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useRouter } from 'expo-router';
import Button from '../components/Button';
import TextField from '../components/TextField';
import SessionStatus from '../components/SessionStatus';
import TreatWheel from '../components/TreatWheel';
import IconBadge from '../components/IconBadge';
import { colors, radii, spacing, surfaces, typography } from '../constants/theme';
import { useAuthenticatedSession } from '../hooks/useAuthenticatedSession';
import { useTreatBudget } from '../hooks/useTreatBudget';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { centsInput, displayDate, euros, euroToCents, MAX_BUDGET_CENTS, shiftDate } from '../lib/budget';
import { getSessionGeneration, isSessionExpired } from '../lib/session';
import { availableCents, calorieAllowance, eligibleTreats, SAVE_MONEY, selectTreat, stopAngle, Treat, TREAT_CATALOGUE, wheelSize } from '../lib/treatRoulette';

type Settings = { owner: string; prices: string[]; calories: string[]; allowance: string; editing: boolean; instant: boolean };
const defaults = (owner: string): Settings => ({ owner, prices: TREAT_CATALOGUE.map(t => centsInput(t.priceCents)),
  calories: TREAT_CATALOGUE.map(t => String(t.calories)), allowance: '', editing: false, instant: false });
type Outcome = { key: string; phase: 'checking' | 'spinning' | 'done'; treat: Treat | null };

export default function TreatRouletteScreen() {
  const router = useRouter();
  const { width, fontScale } = useWindowDimensions();
  const wide = width >= 900 && fontScale <= 1.3;
  const compact = width < 600 || fontScale > 1.3;
  const authentication = useAuthenticatedSession();
  const { session, checking, sessionError, retrySession, loggingOut, handleLogout, logoutError } = authentication;
  const budget = useTreatBudget(session, retrySession);
  const reducedMotion = useReducedMotion();
  const [draft, setDraft] = useState<Settings>(() => defaults(''));
  const settings = draft.owner === budget.owner ? draft : defaults(budget.owner);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [rotation] = useState(() => new Animated.Value(0));
  const animation = useRef<Animated.CompositeAnimation | null>(null);
  const [reveal] = useState(() => new Animated.Value(1));
  const revealAnimation = useRef<Animated.CompositeAnimation | null>(null);
  const [focusedAction, setFocusedAction] = useState('');
  const attempt = useRef(0), locked = useRef(false);
  const key = JSON.stringify([budget.owner, settings.prices, settings.calories, settings.allowance, settings.instant, reducedMotion]);
  const keyRef = useRef(key);
  useLayoutEffect(() => { keyRef.current = key; }, [key]);
  if (outcome && outcome.key !== key) setOutcome(null);
  const visibleOutcome = outcome?.key === key ? outcome : null;
  const busy = budget.loading || loggingOut || visibleOutcome?.phase === 'checking' || visibleOutcome?.phase === 'spinning';
  const allowance = calorieAllowance(settings.allowance);
  const catalogue = TREAT_CATALOGUE.map((treat, i) => ({ ...treat, priceCents: euroToCents(settings.prices[i], MAX_BUDGET_CENTS) ?? -1,
    calories: typeof calorieAllowance(settings.calories[i]) === 'number' ? Number(settings.calories[i]) : -1 }));
  const valid = allowance !== 'invalid' && catalogue.every(treat => treat.priceCents > 0 && treat.calories > 0);
  const money = budget.summary ? availableCents(budget.summary) : null;
  const options = valid ? eligibleTreats(catalogue, money, allowance as number | null) : [];
  const selected = visibleOutcome && visibleOutcome.phase !== 'spinning' ? visibleOutcome.treat : null;

  useEffect(() => {
    const cancel = () => {
      attempt.current++; locked.current = false;
      animation.current?.stop(); revealAnimation.current?.stop();
    };
    cancel();
    rotation.setValue(0);
    reveal.setValue(1);
    return cancel;
  }, [key, rotation, reveal]);

  function change(patch: Partial<Settings>) { setDraft({ ...settings, ...patch }); }
  async function refresh() {
    if (busy || locked.current) return;
    const fresh = await budget.refresh();
    if (!fresh || keyRef.current !== key) return;
    // Keep a previous result unless the verified balance makes it unaffordable.
    if (selected?.kind === 'food' && !eligibleTreats(catalogue, availableCents(fresh), allowance as number | null)
      .some(treat => treat.id === selected.id)) setOutcome(null);
  }
  function showResult(treat: Treat) {
    revealAnimation.current?.stop();
    const instant = reducedMotion || settings.instant;
    reveal.setValue(instant ? 1 : 0);
    setOutcome({ key, phase: 'done', treat });
    if (!instant) {
      revealAnimation.current = Animated.timing(reveal, { toValue: 1, duration: 280, easing: Easing.out(Easing.cubic),
        useNativeDriver: Platform.OS !== 'web', isInteraction: false });
      revealAnimation.current.start();
    }
    if (Platform.OS !== 'web') AccessibilityInfo.announceForAccessibility(treat.kind === 'save' ? treat.name :
      `${treat.name}. Estimated price ${euros(treat.priceCents)}, ${treat.calories} kilocalories. Suggestion only.`);
  }
  async function spin() {
    if (locked.current || busy || !valid || money === null || money <= 0 || !session) return;
    locked.current = true;
    const ticket = ++attempt.current, generation = getSessionGeneration();
    const current = () => ticket === attempt.current && keyRef.current === key && generation === getSessionGeneration() && !isSessionExpired(session);
    setOutcome({ key, phase: 'checking', treat: selected });
    // Another screen/device may have logged a purchase since this page loaded.
    const fresh = await budget.refresh();
    if (!current()) return;
    if (!fresh) { locked.current = false; setOutcome(visibleOutcome); return; }
    const balance = availableCents(fresh);
    const eligible = balance !== null && balance > 0 ? eligibleTreats(catalogue, balance, allowance as number | null) : [];
    const treat = selectTreat(eligible);
    if (!treat) { locked.current = false; setOutcome(null); return; }
    const angle = stopAngle(eligible.findIndex(item => item.id === treat.id), eligible.length);
    rotation.setValue(0);
    const finish = () => {
      if (!current()) return;
      locked.current = false;
      showResult(treat);
    };
    if (reducedMotion || settings.instant) { rotation.setValue(angle % 360); finish(); return; }
    setOutcome({ key, phase: 'spinning', treat: null });
    animation.current = Animated.timing(rotation, { toValue: angle, duration: 3600, easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== 'web', isInteraction: false });
    animation.current.start(({ finished }) => {
      if (finished) finish();
      else if (current()) { locked.current = false; setOutcome(null); }
    });
  }

  if (checking || !session) return <SessionStatus error={sessionError} onRetry={retrySession} />;

  const spinTitle = visibleOutcome?.phase === 'spinning' ? 'Spinning...' : visibleOutcome?.phase === 'checking' ? 'Checking balance...' : selected ? 'Spin again' : 'Spin';
  const spinDisabled = !!busy || !valid || money === null || money <= 0;
  const motionTitle = settings.instant ? 'Enable wheel animation' : 'Use instant results';

  return <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : Platform.OS === 'android' ? 'height' : undefined} keyboardVerticalOffset={88}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.container, width < 500 && styles.narrow]}>
      <View style={[styles.heading, compact && styles.headingCompact]}>
        <View style={styles.headingCopy}><IconBadge name="gift-outline" inverse /><View style={styles.shrink}>
          <Text style={[styles.title, compact && styles.titleCompact]} accessibilityRole="header">Spin Your Savings</Text>
          <Text style={styles.heroBody}>A treat suggestion, within your current weekly balance.</Text>
        </View></View>
        <Button title="Food budget" variant="secondary" tone="inverse" disabled={loggingOut} onPress={() => router.navigate('/budget')} />
      </View>
      <View style={styles.toolbar}><Text style={[styles.caption, styles.shrink]}>{displayDate(budget.week)} - {displayDate(shiftDate(budget.week, 6)!)}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Refresh balance" accessibilityState={{ disabled: !!busy }} disabled={!!busy} onPress={refresh}
          onFocus={() => setFocusedAction('refresh')} onBlur={() => setFocusedAction('')}
          style={({ pressed }) => [styles.quietAction, pressed && styles.pressed, busy && styles.disabled, focusedAction === 'refresh' && styles.focused]}>
          <Text style={styles.quietText}>Refresh balance</Text></Pressable></View>
      {budget.loading && !budget.summary ? <Text style={styles.body} accessibilityLiveRegion="polite">Checking your weekly budget...</Text> : null}
      {budget.error ? <View style={styles.errorBox}><Text accessibilityRole="alert" style={styles.error}>{budget.error}</Text>
        {budget.summary ? <Text style={styles.caption}>Showing your last checked balance. Retry before making a spending decision.</Text> : null}
        <Button title="Retry loading balance" disabled={!!busy} onPress={refresh} /></View> : null}
      {budget.summary ? <>
        <View style={[styles.metrics, compact && styles.metricsCompact]}>
          <View style={[styles.metric, compact && styles.metricCompact]}><Text style={styles.caption}>Weekly budget</Text><Text style={[styles.metricValue, compact && styles.metricValueCompact]}>{budget.summary.weekly_budget_cents === null ? 'Not set' : euros(budget.summary.weekly_budget_cents)}</Text></View>
          <View style={[styles.metric, compact && styles.metricCompact]}><Text style={styles.caption}>Spent this week</Text><Text style={[styles.metricValue, compact && styles.metricValueCompact]}>{euros(budget.summary.total_spent_cents)}</Text></View>
          <View style={[styles.metric, compact && styles.metricCompact, styles.balance]}><Text style={styles.caption}>{budget.summary.over_budget ? 'Over budget by' : 'Remaining this week'}</Text>
            <Text style={[styles.metricValue, compact && styles.metricValueCompact]}>{money === null ? 'Not available' : euros(budget.summary.over_budget ? -budget.summary.remaining_budget_cents! : money)}</Text></View>
        </View>
        {money === null ? <View style={styles.card}><Text style={styles.sectionTitle}>Set a weekly budget first</Text>
          <Text style={styles.body}>Set your weekly target in Food Budget to find affordable treats.</Text>
          <Button title="Set budget in Food Budget" onPress={() => router.navigate('/budget')} disabled={loggingOut} /></View> : null}
        {money !== null && money <= 0 ? <View style={styles.notice}><Text style={styles.sectionTitle}>No room in this week&apos;s budget</Text>
          <Text style={styles.body}>Keep spending on pause. Enjoy a favourite song or a relaxing break instead.</Text></View> : null}
        <View testID={wide ? 'roulette-columns' : 'roulette-stacked'} style={[styles.content, wide && styles.columns]}>
          <View style={[styles.card, styles.wheelPanel, wide && styles.wheelColumn, compact && styles.wheelPanelCompact]}>
            <View style={styles.wheelHeading}><Text style={styles.wheelTitle} accessibilityRole="header">Your wheel</Text></View>
            {money !== null && money > 0 && valid ? <>
              <TreatWheel options={options} size={wheelSize(width)} rotation={rotation} selectedId={selected?.id} highlight={reveal} />
              <Text style={styles.caption}>Affordable treats. The choice is yours.</Text>
              {options.length === 1 ? <Text style={styles.body}>No food estimates fit your budget and calorie settings. Saving is always an option.</Text> : null}
            </> : null}
            <View style={styles.spinActions}>
              <Pressable testID="roulette-spin" accessibilityRole="button" accessibilityLabel={spinTitle}
                accessibilityState={{ disabled: spinDisabled, busy: visibleOutcome?.phase === 'checking' || visibleOutcome?.phase === 'spinning' }}
                disabled={spinDisabled} onPress={() => { void spin(); }} onFocus={() => setFocusedAction('spin')} onBlur={() => setFocusedAction('')}
                style={({ pressed }) => [styles.spinButton, pressed && styles.pressed, spinDisabled && styles.disabled, focusedAction === 'spin' && styles.focused]}>
                <Text style={styles.spinSymbol} accessible={false} aria-hidden>{'\u21bb'}</Text><Text style={styles.spinText}>{spinTitle}</Text>
              </Pressable>
              <View style={styles.secondaryActions}>
                <Pressable accessibilityRole="button" accessibilityLabel="Keep the money" accessibilityState={{ disabled: !!busy }} disabled={!!busy}
                  onPress={() => showResult(SAVE_MONEY)} onFocus={() => setFocusedAction('save')} onBlur={() => setFocusedAction('')}
                  style={({ pressed }) => [styles.quietAction, pressed && styles.pressed, busy && styles.disabled, focusedAction === 'save' && styles.focused]}>
                  <Text style={styles.saveText}>Keep the money</Text></Pressable>
                {reducedMotion ? <Text style={styles.motionCaption}>Reduced motion is on. Instant results.</Text> :
                  <Pressable accessibilityRole="button" accessibilityLabel={motionTitle} accessibilityState={{ disabled: !!busy }} disabled={!!busy}
                    onPress={() => change({ instant: !settings.instant })} onFocus={() => setFocusedAction('motion')} onBlur={() => setFocusedAction('')}
                    style={({ pressed }) => [styles.quietAction, pressed && styles.pressed, busy && styles.disabled, focusedAction === 'motion' && styles.focused]}>
                    <Text style={styles.quietText}>{motionTitle}</Text></Pressable>}
              </View>
            </View>
            <Text style={styles.caption}>Suggestions only. Spinning never logs purchases or food.</Text>
          </View>
          <View style={[styles.details, wide && styles.detailsColumn]}>
            <View accessibilityLiveRegion="polite" accessibilityLabel="Roulette result">
              {selected ? <Animated.View testID="roulette-result" style={[styles.card, styles.result, { opacity: reveal,
                transform: [{ translateY: reveal.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) }] }]}>
                <Text style={styles.kicker}>YOUR PICK</Text><Text style={styles.resultTitle}>{selected.name}</Text>
                {selected.kind === 'food' ? <>
                  <Text style={styles.resultValue}>Est. {euros(selected.priceCents)} {'\u00b7'} {selected.calories} kcal</Text>
                  <Text style={styles.body}>You&apos;d still have {euros(money! - selected.priceCents)} left if you bought it.</Text>
                  <Text style={styles.caption}>Your current balance is unchanged. Check the actual price and portion before logging a purchase.</Text>
                  <Pressable accessibilityRole="button" accessibilityLabel="Open Food Budget to log a purchase" accessibilityState={{ disabled: loggingOut }} disabled={loggingOut}
                    onPress={() => router.navigate('/budget')} onFocus={() => setFocusedAction('purchase')} onBlur={() => setFocusedAction('')}
                    style={({ pressed }) => [styles.quietAction, styles.purchaseAction, pressed && styles.pressed, focusedAction === 'purchase' && styles.focused]}>
                    <Text style={styles.saveText}>Log an actual purchase {'\u2192'}</Text></Pressable>
                </> : <Text style={styles.body}>Keep a little more for later. Your balance is unchanged; no money is moved or recorded as permanent savings.</Text>}
              </Animated.View> : <View testID="roulette-result-placeholder" style={[styles.card, styles.resultPlaceholder]}>
                <Text style={styles.placeholderMark} accessible={false} aria-hidden>{'\u2726'}</Text><Text style={styles.sectionTitle}>Your pick lands here</Text>
                <Text style={styles.body}>Spin for an affordable treat, or keep the money.</Text></View>}
            </View>
            <View style={styles.card}>
              <Text style={styles.sectionTitle} accessibilityRole="header">Optional calorie filter</Text>
              <Text style={styles.caption}>Optional, user-provided calories remaining today.</Text>
              <TextField label="Remaining calories (kcal, optional)" value={settings.allowance} keyboardType="number-pad" placeholder="No calorie filter"
                editable={!busy} maxLength={5} onChangeText={value => change({ allowance: value })}
                error={allowance === 'invalid' ? 'Enter a whole number from 0 to 10,000, or leave blank.' : undefined} />
              <Text style={styles.caption}>{allowance === null ? 'No calorie filter. Calories are approximate.' :
                allowance === 'invalid' ? 'Correct the allowance before spinning.' : `Using your manual allowance: ${allowance} kcal.`}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Customise your wheel" aria-expanded={settings.editing} accessibilityState={{ expanded: settings.editing, disabled: !!busy }} disabled={!!busy}
                onPress={() => change({ editing: !settings.editing })} onFocus={() => setFocusedAction('customise')} onBlur={() => setFocusedAction('')}
                style={({ pressed }) => [styles.disclosure, pressed && styles.pressed, busy && styles.disabled, focusedAction === 'customise' && styles.focused]}>
                <Text style={[styles.smallTitle, styles.shrink]}>Customise your wheel</Text><Text style={styles.disclosureMark} accessible={false} aria-hidden>{settings.editing ? '\u2212' : '+'}</Text>
              </Pressable>
              {!valid ? <Text style={styles.error} accessibilityRole="alert">Correct the allowance or estimates before spinning. Food estimates need a positive price and calorie value.</Text> : null}
              {settings.editing ? <View testID="roulette-customisation" style={styles.customisation}>
                <Text style={styles.caption}>Edit estimates for each portion. Edits stay on this screen for this login.</Text>
                {catalogue.map((treat, i) => <View key={treat.id} style={styles.estimate}>
                  <Text style={styles.smallTitle}>{treat.name}</Text>
                  <TextField label={`${treat.name} estimated price (EUR)`} value={settings.prices[i]} keyboardType="decimal-pad" editable={!busy} maxLength={9}
                    onChangeText={value => change({ prices: settings.prices.map((price, index) => index === i ? value : price) })}
                    error={treat.priceCents <= 0 ? 'Enter a price from EUR 0.01 to 100,000.00, with at most two decimal places.' : undefined} />
                  <TextField label={`${treat.name} estimated calories (kcal)`} value={settings.calories[i]} keyboardType="number-pad" editable={!busy} maxLength={5}
                    onChangeText={value => change({ calories: settings.calories.map((calories, index) => index === i ? value : calories) })}
                    error={treat.calories <= 0 ? 'Enter a whole number from 1 to 10,000 kcal.' : undefined} />
                </View>)}
                <Button title="Reset example estimates" variant="secondary" disabled={!!busy}
                  onPress={() => change({ prices: defaults(budget.owner).prices, calories: defaults(budget.owner).calories })} />
              </View> : null}
            </View>
            {options.length ? <View style={styles.optionsPanel}>
              <Text style={styles.kicker}>ON THE WHEEL</Text>
              <View testID="roulette-options" style={styles.legend}>{options.map(treat => <View key={treat.id}
                testID={`roulette-option-${treat.id}`} style={[styles.legendItem, selected?.id === treat.id && styles.legendSelected]}>
                <View style={styles.legendName}><View style={[styles.dot, { backgroundColor: treat.color }]} />
                  <Text style={[styles.optionName, styles.shrink]}>{treat.name}</Text></View>
                <Text style={styles.caption}>{treat.kind === 'save' ? 'No purchase' : `${euros(treat.priceCents)} \u00b7 ${treat.calories} kcal`}</Text>
              </View>)}</View>
              <Text style={styles.caption}>Example prices &amp; calories, not verified product data.</Text>
            </View> : null}
          </View>
        </View>
      </> : null}
      <View style={styles.footer}><Text style={[styles.caption, styles.shrink]}>Your weekly balance can change; it is not money permanently saved.</Text>
        <Button title={loggingOut ? 'Logging out...' : 'Log out'} variant="quiet" disabled={loggingOut} onPress={handleLogout} /></View>
      {logoutError ? <Text style={styles.error} accessibilityRole="alert">{logoutError}</Text> : null}
    </ScrollView>
  </KeyboardAvoidingView>;
}
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  container: { ...surfaces.page },
  narrow: { padding: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.lg },
  heading: { ...surfaces.hero, padding: spacing.xl, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  headingCompact: { flexDirection: 'column', alignItems: 'stretch' },
  headingCopy: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg, flexGrow: 1, flexShrink: 1, minWidth: 0 },
  titleCompact: { fontSize: 26, lineHeight: 34 },
  heroBody: { ...typography.body, color: colors.onDarkMuted },
  shrink: { flex: 1, minWidth: 0 },
  title: { ...typography.title, color: colors.onDark },
  kicker: { color: colors.primary, fontSize: 10, letterSpacing: 1.4, fontWeight: '700', lineHeight: 16 },
  body: { color: colors.muted, fontSize: 14, lineHeight: 22 },
  caption: { color: colors.muted, fontSize: 12, lineHeight: 19 },
  sectionTitle: { ...typography.section, color: colors.text },
  smallTitle: { color: colors.text, fontSize: 15, fontWeight: '600', lineHeight: 22 },
  notice: { padding: 18, backgroundColor: colors.surfaceMuted, borderRadius: 14, gap: 8 },
  toolbar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 },
  metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  metric: { flexGrow: 1, flexBasis: 180, minWidth: 0, borderRadius: radii.card, padding: spacing.lg, gap: spacing.xs, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  metricsCompact: { flexDirection: 'column', flexWrap: 'nowrap', gap: 0, borderWidth: 1, borderColor: colors.border, borderRadius: 14, overflow: 'hidden' },
  metricCompact: { flexBasis: 'auto', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', borderWidth: 0, borderRadius: 0, padding: 12 },
  metricValueCompact: { fontSize: 20 },
  metricValue: { color: colors.text, fontSize: 24, fontWeight: '700', fontVariant: ['tabular-nums'] },
  balance: { backgroundColor: colors.surfaceMuted, borderColor: colors.softBorder },
  content: { gap: 22, alignItems: 'stretch' },
  columns: { flexDirection: 'row', alignItems: 'flex-start' },
  card: { ...surfaces.card },
  wheelPanel: { alignItems: 'center', padding: 28, backgroundColor: colors.inputSurface, gap: 12 },
  wheelPanelCompact: { padding: 14 },
  wheelColumn: { flex: 1, minWidth: 0 },
  wheelHeading: { gap: 5, alignItems: 'center' },
  wheelTitle: { color: colors.text, fontSize: 24, fontWeight: '700', textAlign: 'center', lineHeight: 31 },
  details: { gap: 16, minWidth: 0 },
  detailsColumn: { width: 360 },
  spinActions: { width: '100%', maxWidth: 420, gap: 4 },
  spinButton: { minHeight: 64, paddingVertical: 16, paddingHorizontal: 24, flexDirection: 'row', flexWrap: 'wrap', gap: 10,
    alignItems: 'center', justifyContent: 'center', borderRadius: 16, backgroundColor: colors.primary, borderWidth: 2, borderColor: colors.primary },
  spinText: { color: colors.primaryText, fontSize: 21, fontWeight: '700', textAlign: 'center', flexShrink: 1 },
  spinSymbol: { color: '#f2e7ba', fontSize: 28, lineHeight: 31 },
  secondaryActions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center', columnGap: 12 },
  quietAction: { minHeight: 44, paddingVertical: 8, paddingHorizontal: 6, borderRadius: 8, borderWidth: 2, borderColor: 'transparent', justifyContent: 'center', maxWidth: '100%' },
  quietText: { color: colors.muted, fontSize: 12, textDecorationLine: 'underline', lineHeight: 19 },
  saveText: { color: colors.primary, fontSize: 14, fontWeight: '600', lineHeight: 21 },
  motionCaption: { color: colors.muted, fontSize: 11, lineHeight: 18, flexShrink: 1, paddingVertical: 8 },
  focused: { borderColor: colors.text },
  pressed: { opacity: 0.75 },
  disabled: { opacity: 0.5 },
  result: { backgroundColor: colors.surfaceMuted, borderColor: colors.softBorder, gap: 10 },
  resultTitle: { color: colors.primary, fontSize: 27, fontWeight: '700', lineHeight: 34 },
  resultValue: { color: colors.primary, fontSize: 19, fontWeight: '700' },
  purchaseAction: { alignSelf: 'flex-start', paddingHorizontal: 0 },
  resultPlaceholder: { alignItems: 'center', justifyContent: 'center', paddingVertical: spacing.xl, backgroundColor: colors.surfaceMuted, borderColor: colors.softBorder },
  placeholderMark: { color: '#96834d', fontSize: 34 },
  disclosure: { minHeight: 50, paddingVertical: 10, paddingHorizontal: 2, borderRadius: 6, borderWidth: 2, borderColor: 'transparent',
    borderTopColor: colors.border, flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  disclosureMark: { color: colors.primary, fontSize: 24 },
  customisation: { gap: 14 },
  estimate: { gap: 10, paddingTop: 14, borderTopWidth: 1, borderTopColor: colors.border },
  optionsPanel: { padding: 4, gap: 10 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  legendItem: { flexGrow: 1, flexBasis: '46%', minWidth: 0, padding: 10, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, gap: 3 },
  legendSelected: { borderColor: colors.softBorder, backgroundColor: colors.surfaceMuted },
  legendName: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  optionName: { color: colors.text, fontSize: 12, fontWeight: '600', lineHeight: 18 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  errorBox: { padding: 18, gap: 12, borderRadius: 14, backgroundColor: colors.errorSurface },
  error: { color: colors.error, fontSize: 14, lineHeight: 21 },
  footer: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 16, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 18 },
});
