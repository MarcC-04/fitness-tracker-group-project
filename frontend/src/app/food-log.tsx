import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, type TextInput, useWindowDimensions, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import Button from '../components/Button';
import IconButton from '../components/IconButton';
import TextField from '../components/TextField';
import SessionStatus from '../components/SessionStatus';
import IconBadge from '../components/IconBadge';
import { colors, radii, spacing, surfaces, typography } from '../constants/theme';
import { useAuthenticatedSession } from '../hooks/useAuthenticatedSession';
import { useFoodLog } from '../hooks/useFoodLog';
import { getSessionGeneration } from '../lib/session';
import { displayDate, isDateOnly, localToday, shiftDate } from '../lib/budget';
import { dayTotals, entryTime, Food, formatAmount, MACRO_LIMITS, matchingFoods, MAX_GRAMS, Nutrition,
  onlineSearchReady, parseGrams, parseNutrient, resultDetails, scaled } from '../lib/foodLog';

type NewFood = { name: string } & Record<keyof Nutrition, string>;
type Draft = { owner: string; mode: 'pick' | 'create'; search: string; foodId: number | null; grams: string;
  newFood: NewFood; errors: Partial<Record<'food' | 'grams' | 'name' | keyof Nutrition, string>> };
const BLANK_FOOD: NewFood = { name: '', calories: '', protein: '', carbs: '', fat: '' };
const newDraft = (owner: string): Draft => ({ owner, mode: 'pick', search: '', foodId: null, grams: '', newFood: BLANK_FOOD, errors: {} });
const MACROS = [['protein', 'Protein'], ['carbs', 'Carbs'], ['fat', 'Fat']] as const;

export default function FoodLogScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ date?: string | string[] }>();
  const { width, fontScale } = useWindowDimensions();
  const wide = width >= 860 && fontScale < 1.4;
  const scrollRef = useRef<ScrollView>(null);
  const inputRef = useRef<TextInput>(null);
  const amountRef = useRef<TextInput>(null);
  const focusSearchAfterChange = useRef(false);
  const contentY = useRef(0);
  const formY = useRef(0);
  const [focusedAction, setFocusedAction] = useState('');
  const today = localToday();
  const day = typeof params.date === 'string' && isDateOnly(params.date) ? params.date : today;
  const previous = shiftDate(day, -1), next = shiftDate(day, 1);
  const { session, checking, sessionError, retrySession, loggingOut, handleLogout, logoutError } = useAuthenticatedSession();
  const draftOwner = session ? `${getSessionGeneration()}:${session.user.id}:${session.access_token}` : '';
  const [draft, setDraft] = useState(newDraft(''));
  // A different account or session never inherits another's half-typed entry.
  const form = draft.owner === draftOwner ? draft : newDraft(draftOwner);
  const log = useFoodLog(session, retrySession, day, today,
    form.mode === 'pick' && form.foodId === null && !loggingOut ? form.search : '');
  const [confirming, setConfirming] = useState<{ owner: string; id: string | number | null }>({ owner: '', id: null });
  const disabled = !log.loaded || log.loading || log.saving || log.needsReload || loggingOut;
  const selected = log.foods.find(item => item.id === form.foodId) ?? null;
  useEffect(() => {
    if (form.mode === 'pick' && !selected && focusSearchAfterChange.current) {
      inputRef.current?.focus();
      focusSearchAfterChange.current = false;
    }
  }, [form.mode, selected]);
  const resultsKey = `${log.owner}:${form.search}`;
  const [expanded, setExpanded] = useState({ key: '', saved: 3, online: 3 });
  const limits = expanded.key === resultsKey ? expanded : { key: resultsKey, saved: 3, online: 3 };
  const matches = matchingFoods(log.foods, form.search, log.foods.length);
  const totals = dayTotals(log.entries);
  const selectDay = (value: string) => router.replace({ pathname: '/food-log', params: { date: value } });

  function update(changes: Partial<Draft>, cleared: (keyof Draft['errors'])[] = []) {
    const errors = { ...form.errors };
    for (const key of cleared) delete errors[key];
    setDraft({ ...form, ...changes, errors });
  }
  function addFood() {
    scrollRef.current?.scrollTo({ y: contentY.current + formY.current, animated: false });
    if (form.mode === 'pick' && selected) amountRef.current?.focus();
    else inputRef.current?.focus();
  }
  function choose(item: Food) { update({ foodId: item.id, search: item.name }, ['food']); }
  // Imports finish later; apply to the latest draft so grams typed meanwhile survive.
  function chooseImported(item: Food) {
    setDraft(current => {
      if (current.owner !== draftOwner) return current;
      const { food: _cleared, ...errors } = current.errors;
      return { ...current, mode: 'pick', foodId: item.id, search: item.name, errors };
    });
  }
  function changeNewFood(key: keyof NewFood, value: string) {
    update({ newFood: { ...form.newFood, [key]: value } }, [key]);
  }
  function save() {
    if (disabled) return;
    const errors: Draft['errors'] = {};
    const grams = parseGrams(form.grams);
    if (grams === null) errors.grams = `Enter an amount above 0 and up to ${MAX_GRAMS} g.`;
    const reset = () => { setDraft(newDraft(draftOwner)); log.clearOnline(); };
    if (form.mode === 'pick') {
      if (!selected) errors.food = 'Choose a food from the list, or create a new one.';
      if (Object.keys(errors).length) { setDraft({ ...form, errors }); return; }
      void log.log(selected!.id, grams!, reset);
      return;
    }
    const name = form.newFood.name.trim();
    if (!name || name.length > 200) errors.name = 'Enter a name of 1-200 characters.';
    const values = {} as Nutrition;
    for (const key of ['calories', 'protein', 'carbs', 'fat'] as const) {
      const value = parseNutrient(form.newFood[key], key);
      if (value === null) errors[key] = `Enter 0-${MACRO_LIMITS[key]}.`;
      else values[key] = value;
    }
    if (Object.keys(errors).length) { setDraft({ ...form, errors }); return; }
    void log.createAndLog({ name, ...values }, grams!, reset);
  }

  if (checking || !session) return <SessionStatus error={sessionError} onRetry={retrySession} />;

  const preview = parseGrams(form.grams);
  const previewFood = form.mode === 'pick' ? selected : null;
  const addForm = (
    <View key="form" testID="food-log-form" onLayout={event => { formY.current = event.nativeEvent.layout.y; }} style={styles.card}>
      <View style={styles.sectionHeading}><IconBadge name="add-outline" small /><Text accessibilityRole="header" style={styles.sectionTitle}>Add food</Text></View>
      <View style={[styles.composer, wide && styles.composerWide]}>
        <View style={[styles.lookup, wide && styles.lookupWide]}>
          <View style={styles.stepHeading}><Text style={styles.stepNumber}>1</Text><Text style={styles.smallHeading}>Choose your food</Text></View>
      <View style={styles.tabs}>
        {(['pick', 'create'] as const).map(mode => (
          <Pressable key={mode} accessibilityRole="tab" accessibilityState={{ selected: form.mode === mode, disabled }}
            disabled={disabled} onPress={() => update({ mode }, ['food', 'name', 'calories', 'protein', 'carbs', 'fat'])}
            onFocus={() => setFocusedAction(mode)} onBlur={() => setFocusedAction('')}
            style={[styles.tab, form.mode === mode && styles.tabActive, focusedAction === mode && styles.focused]}>
            <Text style={[styles.tabText, form.mode === mode && styles.tabTextActive]}>{mode === 'pick' ? 'Choose a food' : 'New food'}</Text>
          </Pressable>
        ))}
      </View>
      {form.mode === 'pick' ? <>
        {selected ? <View style={styles.selectedFood}>
          <View style={styles.resultHeading}><IconBadge name="checkmark-outline" small /><Text style={styles.sourceLabel}>Selected food · per 100 g</Text></View>
          <Text style={styles.entryTitle}>{selected.name}</Text>
          <Text style={styles.caption}>{formatAmount(selected.calories)} kcal · P {formatAmount(selected.protein)} g · C {formatAmount(selected.carbs)} g · F {formatAmount(selected.fat)} g</Text>
          <View style={styles.rowAction}><Button title="Change food" icon="swap-horizontal-outline" variant="secondary" disabled={disabled}
            onPress={() => { focusSearchAfterChange.current = true; setExpanded({ key: '', saved: 3, online: 3 }); update({ foodId: null, search: '' }, ['food']); log.clearOnline(); }} /></View>
        </View> : <TextField inputRef={inputRef} label="Search foods" placeholder="e.g. oats" value={form.search} editable={!disabled}
          onChangeText={search => { update({ search, foodId: null }, ['food']); setExpanded({ key: `${log.owner}:${search}`, saved: 3, online: 3 }); }} error={form.errors.food} autoCorrect={false} />}
        {selected ? null : <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled" style={styles.resultsScroll} contentContainerStyle={[styles.matches, wide && styles.resultColumns]}>
          <View style={[styles.savedGroup, wide && styles.sourceColumn]}>
          <Text style={styles.smallHeading}>Saved foods</Text>
          {matches.length === 0 ? <Text style={styles.caption}>
            {log.foods.length === 0 ? 'No foods saved yet. Create one with “New food”.' : 'No saved foods match.'}
          </Text> : matches.slice(0, limits.saved).map(item => (
            <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={`Choose ${item.name}`} disabled={disabled}
              onFocus={() => setFocusedAction(`saved-${item.id}`)} onBlur={() => setFocusedAction('')}
              onPress={() => choose(item)} style={({ pressed }) => [styles.match, pressed && styles.pressed, focusedAction === `saved-${item.id}` && styles.focused]}>
              <Text style={styles.matchName}>{item.name}</Text>
              <Text style={styles.caption}>{formatAmount(item.calories)} kcal · P {formatAmount(item.protein)} g · C {formatAmount(item.carbs)} g · F {formatAmount(item.fat)} g per 100 g</Text>
            </Pressable>
          ))}
          {matches.length > limits.saved ? <Button title="Show more saved foods" variant="quiet" disabled={disabled}
            onPress={() => setExpanded({ ...limits, saved: limits.saved + 5 })} /> : null}
          </View><View style={[styles.online, wide && styles.sourceColumn]}>
            <Text style={styles.sourceLabel}>Online catalogue · Open Food Facts</Text>
            {log.online.searching ? <View style={styles.resultHeading}>
              <ActivityIndicator size="small" color={colors.primary} accessibilityLabel="Searching Open Food Facts" />
              <Text style={styles.caption} accessibilityLiveRegion="polite">Searching...</Text>
            </View> : null}
            {!onlineSearchReady(form.search) ? <Text style={styles.caption}>
              Type at least 3 characters to search more foods.</Text> : null}
            {log.online.error ? <>
              <Text style={styles.error} accessibilityRole="alert">{log.online.error}</Text>
              <Button title="Retry search" variant="secondary" disabled={disabled || loggingOut}
                onPress={() => void log.searchOnline(form.search)} />
            </> : null}
            {/* A failed search has no results; a failed import keeps them so another can be tried. */}
            {log.online.query && !log.online.searching && (log.online.results.length > 0 || !log.online.error) ? <>
              {!log.online.results.length ? <Text style={styles.caption}>{`No products with full nutrition found for “${log.online.query}”.`}</Text> : null}
              {log.online.results.slice(0, limits.online).map(result => {
                const importing = log.online.importing === result.barcode;
                const details = resultDetails(result);
                return <Pressable key={result.barcode} accessibilityRole="button"
                  accessibilityLabel={`Use ${result.name}${details ? `, ${details}` : ''}`}
                  accessibilityState={{ disabled: !!log.online.importing || loggingOut, busy: importing }}
                  disabled={!!log.online.importing || loggingOut}
                  onPress={() => void log.importOnline(result, chooseImported)}
                  onFocus={() => setFocusedAction(result.barcode)} onBlur={() => setFocusedAction('')}
                  style={({ pressed }) => [styles.match, pressed && styles.pressed, focusedAction === result.barcode && styles.focused]}>
                  <View style={styles.resultHeading}>
                    <Text style={[styles.matchName, styles.shrink]}>{result.name}</Text>
                    {importing ? <Text style={styles.badge}>Adding...</Text> : result.food_id ? <Text style={styles.badge}>Saved</Text> : null}
                  </View>
                  {details ? <Text style={styles.caption}>{details}</Text> : null}
                </Pressable>;
              })}
              {log.online.results.length > limits.online ? <Button title="Show more online foods" variant="quiet" disabled={disabled || !!log.online.importing}
                onPress={() => setExpanded({ ...limits, online: limits.online + 5 })} /> : null}
              {log.online.results.length ? <Text style={styles.caption}>
                Crowd-sourced nutrition. Check against the label.</Text> : null}
            </> : null}
          </View>
        </ScrollView>}
      </> : <>
        <TextField inputRef={inputRef} label="Food name" placeholder="e.g. Greek yoghurt" value={form.newFood.name} maxLength={200}
          editable={!disabled} onChangeText={value => changeNewFood('name', value)} error={form.errors.name} />
        <Text style={styles.caption}>All nutrition fields are required, per 100 g. Enter 0 when a nutrient is zero.</Text>
        <View style={styles.macroGrid}>
          {([['calories', 'Calories (kcal)'], ...MACROS.map(([key, label]) => [key, `${label} (g)`])] as [keyof Nutrition, string][]).map(([key, label]) => (
            <View key={key} style={styles.macroField}>
              <TextField label={label} placeholder="Required" value={form.newFood[key]} keyboardType="decimal-pad"
                editable={!disabled} onChangeText={value => changeNewFood(key, value)} error={form.errors[key]} />
            </View>
          ))}
        </View>
      </>}
        </View>
        <View style={[styles.portion, wide && styles.portionWide]}>
          <View style={styles.stepHeading}><Text style={styles.stepNumber}>2</Text><Text style={styles.smallHeading}>Set your portion</Text></View>
          <Text style={styles.caption}>{form.mode === 'create' ? 'Enter the weight to log with your new food.' : selected ? 'Weigh your portion for accurate nutrition.' : 'Choose a saved food or search the catalogue, then enter your portion.'}</Text>
          <TextField inputRef={amountRef} label="Amount (g)" placeholder="e.g. 150" value={form.grams} keyboardType="decimal-pad" editable={!disabled}
            onChangeText={grams => update({ grams }, ['grams'])} error={form.errors.grams} />
          {previewFood && preview !== null ? <View style={styles.portionPreview}>
            <View style={styles.resultHeading}><IconBadge name="flame-outline" small /><Text style={styles.previewCalories}>{formatAmount(scaled(previewFood, preview).calories)} kcal</Text></View>
            <Text style={styles.notice}>{preview} g of {previewFood.name} ≈ {formatAmount(scaled(previewFood, preview).calories)} kcal</Text>
            <View style={styles.previewMacros}>{MACROS.map(([key, label]) => <View key={key} style={styles.previewMacro}>
              <Text style={styles.caption}>{label}</Text><Text style={styles.previewValue}>{formatAmount(scaled(previewFood, preview)[key])} g</Text>
            </View>)}</View>
          </View> : null}
          <Button icon="add-outline" title={log.saving ? 'Saving...' : form.mode === 'create' ? 'Save food and log it' : 'Log food'} onPress={save} disabled={disabled} />
          <Text style={styles.caption}>Logging to {day === today ? 'today' : displayDate(day)}.</Text>
        </View>
      </View>
    </View>
  );

  const entryList = (
    <View key="entries" testID="food-log-entries" style={styles.card}>
      <View style={styles.sectionHeading}>{wide ? <IconBadge name="list-outline" small /> : null}
        <View style={styles.shrink}><Text accessibilityRole="header" style={styles.sectionTitle}>{day === today ? "Today's food" : 'Food eaten'}</Text>
          <Text style={styles.caption}>{log.entries.length} {log.entries.length === 1 ? 'entry' : 'entries'}</Text></View>
        {wide ? <Button title="Add food" icon="add-outline" variant="secondary" disabled={disabled} onPress={addFood} /> : <IconButton title="Add food" icon="add-outline" variant="secondary" disabled={disabled} onPress={addFood} />}
      </View>
      {log.entries.length === 0 ? <View style={styles.empty}>
        <IconBadge name="restaurant-outline" /><View style={styles.shrink}><Text style={styles.emptyTitle}>Nothing logged yet</Text>
          <Text style={styles.emptyBody}>Start with your first food below. Your daily nutrition will update as you log.</Text></View>
      </View> : <View>
        {wide ? <View style={styles.diaryLabels}><Text style={[styles.caption, styles.shrink]}>FOOD & PORTION</Text>
          <Text style={[styles.caption, styles.diaryMacros]}>PROTEIN · CARBS · FAT</Text><Text style={[styles.caption, styles.calorieCell]}>ENERGY</Text><View style={styles.removeCell} /></View> : null}
        {log.entries.map(item => {
          const values = scaled(item.food, item.grams);
          const isConfirming = confirming.owner === log.owner && confirming.id === item.id;
          return <View key={String(item.id)} style={styles.entryRow}>
            <View style={styles.entryLine}>
              {wide ? <IconBadge name="restaurant-outline" small /> : null}
              <View style={styles.shrink}><Text style={styles.entryTitle}>{item.food.name}</Text>
                <Text style={styles.caption}>{entryTime(item.eaten_at)} · {formatAmount(item.grams)} g</Text>
              </View>
              {wide ? <Text style={[styles.caption, styles.diaryMacros]}>P {formatAmount(values.protein)} g · C {formatAmount(values.carbs)} g · F {formatAmount(values.fat)} g</Text> : null}
              {wide ? <Text style={[styles.entryCalories, styles.calorieCell]}>{formatAmount(values.calories)} kcal</Text> : null}
              <IconButton title="Remove" icon="trash-outline" accessibilityLabel={`Remove ${item.food.name}`} disabled={disabled} onPress={() => setConfirming({ owner: log.owner, id: item.id })} />
            </View>
            {!wide ? <View style={styles.mobileNutrition}><Text style={[styles.caption, styles.shrink]}>P {formatAmount(values.protein)} g · C {formatAmount(values.carbs)} g · F {formatAmount(values.fat)} g</Text>
              <Text style={styles.entryCalories}>{formatAmount(values.calories)} kcal</Text></View> : null}
            {isConfirming ? <View style={styles.deleteBox}>
              <Text style={styles.deleteTitle}>{`Remove ${item.food.name}?`}</Text>
              <View style={styles.actions}>
                <View style={styles.action}><Button title="Keep entry" variant="secondary" disabled={disabled} onPress={() => setConfirming({ owner: '', id: null })} /></View>
                <View style={styles.action}><Button title="Remove entry" disabled={disabled}
                  onPress={() => { if (!disabled) void log.remove(item.id, () => setConfirming({ owner: '', id: null })); }} /></View>
              </View>
            </View> : null}
          </View>;
        })}
      </View>}
    </View>
  );

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : Platform.OS === 'android' ? 'height' : undefined} keyboardVerticalOffset={88}>
      <ScrollView ref={scrollRef} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.container, width < 500 && styles.narrow]}>
        <View style={styles.pageHeading}>
          <View style={styles.headingCopy}><IconBadge name="restaurant-outline" /><View style={styles.shrink}><Text accessibilityRole="header" style={styles.pageTitle}>Food log</Text><Text style={styles.body}>Track what you eat and your daily nutrition.</Text></View></View>
          <View style={styles.dayBar}>
            <IconButton title="Previous" accessibilityLabel="Previous day" icon="chevron-back" variant="secondary" disabled={log.saving || loggingOut || !previous} onPress={() => previous && selectDay(previous)} />
            <View style={styles.dayCopy}><Text style={styles.kicker}>{day === today ? 'TODAY' : day === shiftDate(today, -1) ? 'YESTERDAY' : day < today ? 'PAST DAY' : 'FUTURE DAY'}</Text><Text style={styles.dayTitle}>{displayDate(day)}</Text></View>
            <IconButton title="Next" accessibilityLabel="Next day" icon="chevron-forward" variant="secondary" disabled={log.saving || loggingOut || !next} onPress={() => next && selectDay(next)} />
            {day !== today ? <Button title="Today" variant="quiet" disabled={log.saving || loggingOut} onPress={() => selectDay(today)} /> : null}
          </View>
        </View>
        {log.error ? <View style={styles.errorBox}>
          <Text style={styles.error} accessibilityRole="alert">{log.error}</Text>
          {log.needsReload && !log.loading ? <Button title="Retry loading food log" onPress={log.refresh} disabled={log.saving || loggingOut} /> : null}
        </View> : null}
        {log.message ? <Text style={styles.success} accessibilityLiveRegion="polite">{log.message}</Text> : null}
        {log.loading || (!log.loaded && !log.error) ? <View style={styles.loading}><Text style={styles.body}>Loading your food log...</Text></View> : null}
        {log.loaded && !log.loading ? <>
          <View testID="food-log-totals" style={styles.totals}>
            <View style={styles.calorieTotal}><IconBadge name="flame-outline" inverse />
              <View style={styles.shrink}><Text style={styles.calorieCaption}>Total calories</Text>
                <Text style={styles.calorieNumber}>{formatAmount(totals.calories)} <Text style={styles.calorieUnit}>kcal</Text></Text>
</View>
            </View>
            <View style={[styles.macroTotals, !wide && styles.mobileMacros]}>
              {MACROS.map(([key, label]) => <View key={key} style={styles.macroTotal}>
                <Text style={styles.caption}>{label}</Text><Text style={[styles.macroNumber, !wide && styles.mobileMacroNumber]}>{formatAmount(totals[key])} g</Text>
              </View>)}
            </View>
          </View>
          <View onLayout={event => { contentY.current = event.nativeEvent.layout.y; }} style={styles.content}>
            {wide || log.entries.length > 0 ? [entryList, addForm] : [addForm, entryList]}
          </View>
        </> : null}
        <View style={styles.footer}>
          <Text style={[styles.caption, styles.shrink]}>Your food log is private to your account. Foods you create are shared with everyone.</Text>
          <Button title={loggingOut ? 'Logging out...' : 'Log out'} variant="quiet" onPress={handleLogout} disabled={loggingOut} />
        </View>
        {logoutError ? <Text style={styles.error} accessibilityRole="alert">{logoutError}</Text> : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  container: { ...surfaces.page, gap: 20 },
  narrow: { padding: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.lg },
  pageHeading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 20 },
  headingCopy: { flexDirection: 'row', alignItems: 'center', flexGrow: 1, flexShrink: 1, gap: 16, minWidth: 0 },
  pageTitle: { ...typography.title, color: colors.text },
  shrink: { flex: 1, minWidth: 0 },
  body: { ...typography.body, color: colors.muted },
  caption: { ...typography.caption, color: colors.muted },
  kicker: { ...typography.eyebrow, color: colors.primary },
  dayBar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  dayCopy: { paddingHorizontal: 10, flexShrink: 1, gap: 2 },
  dayTitle: { color: colors.text, fontSize: 15, fontWeight: '600', lineHeight: 22 },
  totals: { ...surfaces.card, padding: 10, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 20 },
  calorieTotal: { flexGrow: 1, flexShrink: 1, flexBasis: 320, minWidth: 0, padding: 12, borderRadius: 12, backgroundColor: colors.navy, flexDirection: 'row', alignItems: 'center', gap: 16 },
  calorieCaption: { ...typography.caption, color: colors.onDarkMuted },
  calorieNumber: { color: colors.onDark, fontSize: 30, lineHeight: 38, fontWeight: '700', fontVariant: ['tabular-nums'] },
  calorieUnit: { fontSize: 18, fontWeight: '500' },
  macroTotals: { flexGrow: 1.5, flexShrink: 1, flexBasis: 400, maxWidth: '100%', flexDirection: 'row', flexWrap: 'wrap', gap: 12, minWidth: 0 },
  mobileMacros: { gap: 4 },
  mobileMacroNumber: { fontSize: 20, lineHeight: 26 },
  macroTotal: { flexGrow: 1, flexBasis: 64, padding: 8, borderLeftWidth: 1, borderLeftColor: colors.border, gap: 4 },
  macroNumber: { color: colors.text, fontSize: 22, lineHeight: 28, fontWeight: '700', fontVariant: ['tabular-nums'] },
  content: { gap: 16, alignItems: 'stretch' },
  card: { ...surfaces.card, padding: 16, gap: 12 },
  sectionTitle: { ...typography.section, color: colors.text },
  sectionHeading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 },
  composer: { gap: 20 },
  composerWide: { flexDirection: 'row', alignItems: 'flex-start' },
  lookup: { gap: 12, minWidth: 0 },
  lookupWide: { flex: 1.7 },
  stepHeading: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  stepNumber: { color: colors.primary, fontSize: 12, fontWeight: '700', backgroundColor: colors.surfaceMuted, overflow: 'hidden', borderRadius: 14, paddingHorizontal: 8, paddingVertical: 4 },
  smallHeading: { color: colors.text, fontSize: 15, fontWeight: '700', lineHeight: 23 },
  portion: { gap: 10, backgroundColor: colors.surfaceMuted, borderRadius: radii.control, padding: 16, borderWidth: 1, borderColor: colors.softBorder, minWidth: 0 },
  portionWide: { flex: 1 },
  portionPreview: { gap: 10 },
  previewCalories: { fontSize: 25, lineHeight: 32, color: colors.navy, fontWeight: '700' },
  previewMacros: { flexDirection: 'row', flexWrap: 'wrap', gap: 16 },
  previewMacro: { flexGrow: 1, gap: 2 },
  previewValue: { fontSize: 15, color: colors.text, fontWeight: '600' },
  tabs: { flexDirection: 'row', borderRadius: 10, backgroundColor: colors.background, padding: 4, gap: 4 },
  tab: { flex: 1, minHeight: 44, borderWidth: 1, borderColor: 'transparent', padding: spacing.sm, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  tabActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  tabText: { color: colors.muted, fontSize: 14, fontWeight: '600' },
  tabTextActive: { color: colors.onDark },
  resultsScroll: { maxHeight: 250 },
  matches: { gap: 12 },
  resultColumns: { flexDirection: 'row', alignItems: 'flex-start' },
  savedGroup: { minWidth: 0, gap: 6 },
  sourceColumn: { flex: 1 },
  online: { minWidth: 0, gap: 6, backgroundColor: colors.surfaceMuted, padding: 12, borderRadius: 10 },
  match: { padding: 10, borderRadius: radii.control, borderWidth: 1, borderColor: colors.border, gap: 3, minHeight: 44, backgroundColor: colors.inputSurface },
  pressed: { backgroundColor: colors.surfaceMuted },
  focused: { borderColor: colors.text },
  matchName: { color: colors.text, fontSize: 14, fontWeight: '600', lineHeight: 20 },
  sourceLabel: { ...typography.caption, color: colors.primary, fontWeight: '600' },
  resultHeading: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  selectedFood: { padding: 16, borderRadius: radii.control, borderWidth: 1, borderColor: colors.softBorder, backgroundColor: colors.surfaceMuted, gap: 10 },
  rowAction: { alignSelf: 'flex-start', maxWidth: '100%' },
  badge: { color: colors.primary, fontSize: 12, fontWeight: '600', backgroundColor: colors.surfaceMuted, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2, overflow: 'hidden' },
  macroGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  macroField: { flexGrow: 1, flexBasis: 140, minWidth: 0 },
  notice: { color: colors.primary, fontSize: 13, lineHeight: 20 },
  diaryLabels: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingBottom: 8 },
  diaryMacros: { width: 270 },
  calorieCell: { width: 100, textAlign: 'right' },
  removeCell: { width: 44 },
  entryRow: { borderTopWidth: 1, borderTopColor: colors.border, paddingVertical: 8, gap: 4 },
  mobileNutrition: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 },
  entryLine: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 },
  entryTitle: { color: colors.text, fontSize: 15, fontWeight: '600', lineHeight: 22 },
  entryCalories: { color: colors.text, fontSize: 16, fontWeight: '700', fontVariant: ['tabular-nums'] },
  empty: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.background, borderRadius: 10, padding: 16, gap: 16 },
  emptyTitle: { color: colors.text, fontSize: 17, fontWeight: '600', lineHeight: 25 },
  emptyBody: { color: colors.muted, fontSize: 14, lineHeight: 22, maxWidth: 600 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  action: { flexGrow: 1, flexBasis: 120, minWidth: 0 },
  deleteBox: { backgroundColor: colors.errorSurface, borderRadius: 10, padding: 14, gap: 12 },
  deleteTitle: { color: colors.error, fontSize: 15, fontWeight: '600', lineHeight: 22 },
  loading: { padding: 24, borderRadius: 14, backgroundColor: colors.surface },
  errorBox: { padding: 16, borderRadius: 12, borderWidth: 1, borderColor: colors.errorBorder, backgroundColor: colors.errorSurface, gap: 12 },
  error: { color: colors.error, fontSize: 14, lineHeight: 21 },
  success: { color: colors.success, fontSize: 14, lineHeight: 21 },
  footer: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 16, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 12 },
});
