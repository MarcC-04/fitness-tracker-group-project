import { useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import Button from '../components/Button';
import TextField from '../components/TextField';
import SessionStatus from '../components/SessionStatus';
import { colors } from '../constants/theme';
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
  const { width } = useWindowDimensions();
  const wide = width >= 860;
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
  const matches = matchingFoods(log.foods, form.search);
  const totals = dayTotals(log.entries);
  const selectDay = (value: string) => router.replace({ pathname: '/food-log', params: { date: value } });

  function update(changes: Partial<Draft>, cleared: (keyof Draft['errors'])[] = []) {
    const errors = { ...form.errors };
    for (const key of cleared) delete errors[key];
    setDraft({ ...form, ...changes, errors });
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
    <View testID="food-log-form" style={[styles.card, wide && styles.formColumn]}>
      <Text style={styles.kicker}>{day === today ? 'WHAT DID YOU EAT?' : `ADDING TO ${displayDate(day).toUpperCase()}`}</Text>
      <Text style={styles.sectionTitle}>Log food</Text>
      <View style={styles.tabs}>
        {(['pick', 'create'] as const).map(mode => (
          <Pressable key={mode} accessibilityRole="tab" accessibilityState={{ selected: form.mode === mode, disabled }}
            disabled={disabled} onPress={() => update({ mode }, ['food', 'name', 'calories', 'protein', 'carbs', 'fat'])}
            style={[styles.tab, form.mode === mode && styles.tabActive]}>
            <Text style={[styles.tabText, form.mode === mode && styles.tabTextActive]}>{mode === 'pick' ? 'Choose a food' : 'New food'}</Text>
          </Pressable>
        ))}
      </View>
      {form.mode === 'pick' ? <>
        <TextField label="Search foods" placeholder="e.g. oats" value={form.search} editable={!disabled}
          onChangeText={search => update({ search, foodId: null }, ['food'])} error={form.errors.food} autoCorrect={false} />
        {selected ? null : <View style={styles.matches}>
          <Text style={styles.smallHeading}>Saved foods</Text>
          {matches.length === 0 ? <Text style={styles.caption}>
            {log.foods.length === 0 ? 'No foods saved yet. Create one with “New food”.' : 'No saved foods match.'}
          </Text> : matches.map(item => (
            <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={`Choose ${item.name}`} disabled={disabled}
              onPress={() => choose(item)} style={({ pressed }) => [styles.match, pressed && styles.pressed]}>
              <Text style={styles.matchName}>{item.name}</Text>
              <Text style={styles.caption}>{formatAmount(item.calories)} kcal · P {formatAmount(item.protein)} · C {formatAmount(item.carbs)} · F {formatAmount(item.fat)} per 100 g</Text>
            </Pressable>
          ))}
          <View style={styles.online}>
            <Text style={styles.smallHeading}>Open Food Facts</Text>
            {log.online.searching ? <View style={styles.resultHeading}>
              <ActivityIndicator size="small" color={colors.primary} accessibilityLabel="Searching Open Food Facts" />
              <Text style={styles.caption} accessibilityLiveRegion="polite">Searching Open Food Facts...</Text>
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
              <Text style={styles.smallHeading}>{log.online.results.length
                ? `Open Food Facts results for “${log.online.query}”`
                : `No products with full nutrition found for “${log.online.query}”.`}</Text>
              {log.online.results.map(result => {
                const importing = log.online.importing === result.barcode;
                const details = resultDetails(result);
                return <Pressable key={result.barcode} accessibilityRole="button"
                  accessibilityLabel={`Use ${result.name}${details ? `, ${details}` : ''}`}
                  accessibilityState={{ disabled: !!log.online.importing || loggingOut, busy: importing }}
                  disabled={!!log.online.importing || loggingOut}
                  onPress={() => void log.importOnline(result, chooseImported)}
                  style={({ pressed }) => [styles.match, pressed && styles.pressed]}>
                  <View style={styles.resultHeading}>
                    <Text style={[styles.matchName, styles.shrink]}>{result.name}</Text>
                    {importing ? <Text style={styles.badge}>Adding...</Text> : result.food_id ? <Text style={styles.badge}>Saved</Text> : null}
                  </View>
                  {details ? <Text style={styles.caption}>{details}</Text> : null}
                </Pressable>;
              })}
              {log.online.results.length ? <Text style={styles.caption}>
                Nutrition comes from Open Food Facts, a crowd-sourced database. Check it against the label if it looks off.</Text> : null}
            </> : null}
          </View>
        </View>}
      </> : <>
        <TextField label="Food name" placeholder="e.g. Greek yoghurt" value={form.newFood.name} maxLength={200}
          editable={!disabled} onChangeText={value => changeNewFood('name', value)} error={form.errors.name} />
        <Text style={styles.caption}>Nutrition per 100 g, as printed on most labels.</Text>
        <View style={styles.macroGrid}>
          {([['calories', 'Calories (kcal)'], ...MACROS.map(([key, label]) => [key, `${label} (g)`])] as [keyof Nutrition, string][]).map(([key, label]) => (
            <View key={key} style={styles.macroField}>
              <TextField label={label} placeholder="0" value={form.newFood[key]} keyboardType="decimal-pad"
                editable={!disabled} onChangeText={value => changeNewFood(key, value)} error={form.errors[key]} />
            </View>
          ))}
        </View>
      </>}
      <TextField label="Amount (g)" placeholder="e.g. 150" value={form.grams} keyboardType="decimal-pad" editable={!disabled}
        onChangeText={grams => update({ grams }, ['grams'])} error={form.errors.grams} />
      {previewFood && preview !== null ? <Text style={styles.notice}>
        {preview} g of {previewFood.name} ≈ {formatAmount(scaled(previewFood, preview).calories)} kcal
      </Text> : null}
      <Button title={log.saving ? 'Saving...' : form.mode === 'create' ? 'Save food and log it' : 'Log food'} onPress={save} disabled={disabled} />
    </View>
  );

  const entryList = (
    <View testID="food-log-entries" style={[styles.card, wide && styles.listColumn]}>
      <View style={styles.sectionHeading}>
        <Text style={[styles.sectionTitle, styles.shrink]}>{day === today ? "Today's food" : 'Food eaten'}</Text>
        <View style={styles.count}><Text style={styles.countText}>{log.entries.length} {log.entries.length === 1 ? 'entry' : 'entries'}</Text></View>
      </View>
      {log.entries.length === 0 ? <View style={styles.empty}>
        <Text style={styles.emptyTitle}>Nothing logged yet</Text>
        <Text style={styles.emptyBody}>Add what you eat to see your calories and macros for the day.</Text>
      </View> : log.entries.map(item => {
        const values = scaled(item.food, item.grams);
        const isConfirming = confirming.owner === log.owner && confirming.id === item.id;
        return <View key={String(item.id)} style={styles.entryRow}>
          <View style={styles.entryHeading}>
            <View style={styles.shrink}>
              <Text style={styles.entryTitle}>{item.food.name}</Text>
              <Text style={styles.caption}>{entryTime(item.eaten_at)} · {formatAmount(item.grams)} g · P {formatAmount(values.protein)} g · C {formatAmount(values.carbs)} g · F {formatAmount(values.fat)} g</Text>
            </View>
            <Text style={styles.entryCalories}>{formatAmount(values.calories)} kcal</Text>
          </View>
          {isConfirming ? <View style={styles.deleteBox}>
            <Text style={styles.deleteTitle}>{`Remove ${item.food.name}?`}</Text>
            <View style={styles.actions}>
              <View style={styles.action}><Button title="Keep entry" variant="secondary" disabled={disabled} onPress={() => setConfirming({ owner: '', id: null })} /></View>
              <View style={styles.action}><Button title="Remove entry" disabled={disabled}
                onPress={() => { if (!disabled) void log.remove(item.id, () => setConfirming({ owner: '', id: null })); }} /></View>
            </View>
          </View> : <View style={styles.rowAction}>
            <Button title="Remove" variant="secondary" disabled={disabled} onPress={() => setConfirming({ owner: log.owner, id: item.id })} />
          </View>}
        </View>;
      })}
    </View>
  );

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : Platform.OS === 'android' ? 'height' : undefined} keyboardVerticalOffset={88}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.container, width < 500 && styles.narrow]}>
        <View style={styles.pageHeading}>
          <View style={styles.shrink}>
            <Text style={styles.kicker}>FUEL THE WORK.</Text>
            <Text style={styles.title}>Food log</Text>
            <Text style={styles.body}>Track what you eat and see your calories and macros add up.</Text>
          </View>
          <View style={styles.navigation}><Button title="Dashboard" variant="secondary" onPress={() => router.dismissTo('/dashboard')} disabled={loggingOut} /></View>
        </View>

        <View style={[styles.dayCard, wide && styles.dayCardWide]}>
          <View style={styles.shrink}>
            <Text style={styles.kicker}>{day === today ? 'TODAY' : day === shiftDate(today, -1) ? 'YESTERDAY' : day < today ? 'PAST DAY' : 'FUTURE DAY'}</Text>
            <Text style={styles.dayTitle}>{displayDate(day)}</Text>
          </View>
          <View style={[styles.actions, wide && styles.dayActionsWide]}>
            <View style={styles.action}><Button title="Previous day" variant="secondary" disabled={log.saving || loggingOut || !previous} onPress={() => previous && selectDay(previous)} /></View>
            <View style={styles.action}><Button title="Next day" variant="secondary" disabled={log.saving || loggingOut || !next} onPress={() => next && selectDay(next)} /></View>
            {day !== today ? <View style={styles.action}><Button title="Today" variant="secondary" disabled={log.saving || loggingOut} onPress={() => selectDay(today)} /></View> : null}
          </View>
        </View>

        {log.error ? <View style={styles.errorBox}>
          <Text style={styles.error} accessibilityRole="alert">{log.error}</Text>
          {log.needsReload && !log.loading ? <View style={styles.retryAction}><Button title="Retry loading food log" onPress={log.refresh} disabled={log.saving || loggingOut} /></View> : null}
        </View> : null}
        {log.message ? <Text style={styles.success} accessibilityLiveRegion="polite">{log.message}</Text> : null}
        {log.loading || (!log.loaded && !log.error) ? <View style={styles.loading}><Text style={styles.body}>Loading your food log...</Text></View> : null}

        {log.loaded && !log.loading ? <>
          <View testID="food-log-totals" style={styles.totals}>
            <View style={styles.calorieTotal}>
              <Text style={styles.calorieNumber}>{formatAmount(totals.calories)}</Text>
              <Text style={styles.caption}>kcal {day === today ? 'today' : 'this day'}</Text>
            </View>
            <View style={styles.macroTotals}>
              {MACROS.map(([key, label]) => (
                <View key={key} style={styles.macroTotal}>
                  <Text style={styles.macroNumber}>{formatAmount(totals[key])} g</Text>
                  <Text style={styles.caption}>{label}</Text>
                </View>
              ))}
            </View>
          </View>
          <View style={[styles.content, wide && styles.columns]}>
            {wide ? <>{entryList}{addForm}</> : <>{addForm}{entryList}</>}
          </View>
        </> : null}

        <View style={styles.footer}>
          <Text style={[styles.caption, styles.shrink]}>Your food log is private to your account. Foods you create are shared with everyone.</Text>
          <View style={styles.navigation}><Button title={loggingOut ? 'Logging out...' : 'Log out'} variant="secondary" onPress={handleLogout} disabled={loggingOut} /></View>
        </View>
        {logoutError ? <Text style={styles.error} accessibilityRole="alert">{logoutError}</Text> : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  container: { padding: 28, paddingBottom: 48, gap: 22, width: '100%', maxWidth: 1440, alignSelf: 'center' },
  narrow: { padding: 16, paddingBottom: 32, gap: 14 },
  pageHeading: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 16 },
  shrink: { flex: 1, minWidth: 0 },
  navigation: { minWidth: 140, maxWidth: '100%' },
  kicker: { color: colors.primary, fontSize: 11, letterSpacing: 1.1, fontWeight: '700', lineHeight: 17 },
  title: { color: colors.text, fontSize: 32, fontWeight: '700', marginVertical: 8 },
  body: { color: colors.muted, fontSize: 14, lineHeight: 21 },
  caption: { color: colors.muted, fontSize: 12, lineHeight: 18 },
  dayCard: { borderRadius: 14, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, padding: 18, gap: 18 },
  dayCardWide: { flexDirection: 'row', alignItems: 'center' },
  dayActionsWide: { maxWidth: 560, flex: 1 },
  dayTitle: { color: colors.text, fontSize: 19, fontWeight: '600', lineHeight: 27 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  action: { flexGrow: 1, flexBasis: 120, minWidth: 0 },
  rowAction: { alignSelf: 'flex-start', minWidth: 120 },
  retryAction: { alignSelf: 'flex-start', maxWidth: '100%' },
  loading: { padding: 24, borderRadius: 14, backgroundColor: colors.surface },
  totals: { borderRadius: 16, padding: 20, backgroundColor: '#eaf1e9', flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 20 },
  calorieTotal: { minWidth: 140 },
  calorieNumber: { color: colors.primary, fontSize: 40, fontWeight: '700', fontVariant: ['tabular-nums'] },
  macroTotals: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 12, minWidth: 220 },
  macroTotal: { flexGrow: 1, flexBasis: 80, padding: 12, borderRadius: 12, backgroundColor: colors.surface },
  macroNumber: { color: colors.text, fontSize: 18, fontWeight: '700', fontVariant: ['tabular-nums'] },
  content: { gap: 20, alignItems: 'stretch' },
  columns: { flexDirection: 'row', alignItems: 'flex-start' },
  card: { backgroundColor: colors.surface, borderRadius: 16, borderWidth: 1, borderColor: colors.border, padding: 20, gap: 16, minWidth: 0 },
  listColumn: { flex: 1 },
  formColumn: { flexGrow: 1, flexShrink: 1, flexBasis: 360, maxWidth: 440 },
  sectionTitle: { color: colors.text, fontSize: 21, fontWeight: '700', lineHeight: 28 },
  sectionHeading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 },
  count: { borderRadius: 20, backgroundColor: '#edf3ed', paddingHorizontal: 12, paddingVertical: 7 },
  countText: { color: colors.primary, fontSize: 12, fontWeight: '600' },
  tabs: { flexDirection: 'row', borderRadius: 10, backgroundColor: colors.background, padding: 4, gap: 4 },
  tab: { flex: 1, minHeight: 44, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  tabActive: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  tabText: { color: colors.muted, fontSize: 14, fontWeight: '600' },
  tabTextActive: { color: colors.primary },
  matches: { gap: 6 },
  match: { padding: 12, borderRadius: 10, borderWidth: 1, borderColor: colors.border, gap: 3, minHeight: 44 },
  pressed: { backgroundColor: '#eaf1e9' },
  matchName: { color: colors.text, fontSize: 15, fontWeight: '600' },
  online: { gap: 8, marginTop: 6 },
  smallHeading: { color: colors.text, fontSize: 14, fontWeight: '600', marginTop: 4 },
  resultHeading: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  badge: { color: colors.primary, fontSize: 12, fontWeight: '600', backgroundColor: '#edf3ed', borderRadius: 10,
    paddingHorizontal: 8, paddingVertical: 2, overflow: 'hidden' },
  macroGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  macroField: { flexGrow: 1, flexBasis: 140, minWidth: 0 },
  notice: { color: colors.primary, fontSize: 13, lineHeight: 20 },
  entryRow: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 16, gap: 12 },
  entryHeading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 14 },
  entryTitle: { color: colors.text, fontSize: 16, fontWeight: '600', lineHeight: 23, marginBottom: 3 },
  entryCalories: { color: colors.text, fontSize: 17, fontWeight: '700', fontVariant: ['tabular-nums'] },
  empty: { alignItems: 'center', paddingVertical: 30, gap: 10 },
  emptyTitle: { color: colors.text, fontSize: 19, fontWeight: '600', textAlign: 'center' },
  emptyBody: { color: colors.muted, fontSize: 14, lineHeight: 22, textAlign: 'center', maxWidth: 360 },
  deleteBox: { backgroundColor: '#fff1ed', borderRadius: 10, padding: 14, gap: 12 },
  deleteTitle: { color: colors.error, fontSize: 15, fontWeight: '600', lineHeight: 22 },
  errorBox: { padding: 16, borderRadius: 12, borderWidth: 1, borderColor: '#e8c7c1', backgroundColor: '#fff1ed', gap: 12 },
  error: { color: colors.error, fontSize: 14, lineHeight: 21 },
  success: { color: colors.success, fontSize: 14, lineHeight: 21 },
  footer: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 16, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 20 },
});
