import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import Button from '../components/Button';
import TextField from '../components/TextField';
import SessionStatus from '../components/SessionStatus';
import BudgetOverview from '../components/BudgetOverview';
import { colors } from '../constants/theme';
import { useAuthenticatedSession } from '../hooks/useAuthenticatedSession';
import { useFoodBudget } from '../hooks/useFoodBudget';
import { getSessionGeneration } from '../lib/session';
import { centsInput, displayDate, euros, euroToCents, isDateOnly, localToday, MAX_BUDGET_CENTS,
  Purchase, shiftDate, weekOf } from '../lib/budget';

type Draft = { owner: string; week: string; dateEdited: boolean; id: string | null; description: string; amount: string; date: string;
  errors: { description?: string; amount?: string; date?: string } };
const newDraft = (owner: string, week: string, date: string): Draft => ({ owner, week, dateEdited: false, id: null, description: '', amount: '', date, errors: {} });

export default function BudgetScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ week?: string | string[] }>();
  const { width, fontScale } = useWindowDimensions();
  const compact = width < 600 || fontScale > 1.3;
  const wide = width >= 860 && fontScale <= 1.3;
  const today = localToday();
  const thisWeek = weekOf(today)!;
  const week = (typeof params.week === 'string' && weekOf(params.week)) || thisWeek;
  const previous = shiftDate(week, -7), next = shiftDate(week, 7);
  const authentication = useAuthenticatedSession();
  const { session, checking, sessionError, retrySession, loggingOut, handleLogout, logoutError } = authentication;
  const budget = useFoodBudget(session, retrySession, week);
  const defaultDate = week === thisWeek ? today : week;
  const draftOwner = session ? `${getSessionGeneration()}:${session.user.id}:${session.access_token}` : '';
  const [draft, setDraft] = useState(newDraft('', week, today));
  // Untouched dates follow the week; explicit dates survive week navigation and
  // reloads of server data. Editing a different week's purchase starts fresh.
  const form = draft.owner !== draftOwner || (draft.id && draft.week !== week)
    ? newDraft(draftOwner, week, defaultDate)
    : { ...draft, week, date: draft.dateEdited || draft.id ? draft.date : defaultDate };
  const [budgetDraft, setBudgetDraft] = useState({ owner: '', open: false, value: '', error: '' });
  const editingBudget = budgetDraft.owner === budget.owner && budgetDraft.open;
  const [confirmation, setConfirmation] = useState({ owner: '', id: '' });
  const disabled = !budget.loaded || budget.loading || budget.saving || budget.needsReload || loggingOut;
  const navigatingDisabled = budget.saving || loggingOut;
  const selectWeek = (value: string) => router.replace({ pathname: '/budget', params: { week: value } });

  function change(field: 'description' | 'amount' | 'date', value: string) {
    setDraft({ ...form, [field]: value, dateEdited: form.dateEdited || field === 'date', errors: { ...form.errors, [field]: undefined } });
  }
  function edit(item: Purchase) {
    setConfirmation({ owner: '', id: '' });
    setDraft({ owner: draftOwner, week, dateEdited: true, id: item.id, description: item.description,
      amount: centsInput(item.amount_cents), date: item.purchased_on, errors: {} });
  }
  function savePurchase() {
    if (disabled) return;
    const errors: Draft['errors'] = {};
    if (!form.description.trim() || form.description.trim().length > 200) errors.description = 'Enter a description of 1-200 characters.';
    const cents = euroToCents(form.amount);
    if (cents === null) errors.amount = 'Enter €0.00-€21,474,836.47, with at most two decimal places.';
    if (!isDateOnly(form.date.trim())) errors.date = 'Enter a real date as YYYY-MM-DD.';
    if (Object.keys(errors).length) { setDraft({ ...form, errors }); return; }
    const values = { description: form.description.trim(), amount_cents: cents!, purchased_on: form.date.trim() };
    const confirmed = () => setDraft(newDraft(draftOwner, week, defaultDate));
    if (form.id) void budget.edit(form.id, values, confirmed);
    else void budget.create(values, confirmed);
  }
  function openBudget() {
    setBudgetDraft({ owner: budget.owner, open: true, error: '',
      value: budget.summary?.weekly_budget_cents == null ? '' : centsInput(budget.summary.weekly_budget_cents) });
  }
  function saveBudget() {
    if (disabled) return;
    const cents = euroToCents(budgetDraft.value, MAX_BUDGET_CENTS);
    if (cents === null) { setBudgetDraft({ ...budgetDraft, error: 'Enter €0.00-€100,000.00, with at most two decimal places.' }); return; }
    void budget.saveBudget(cents, () => setBudgetDraft({ owner: '', open: false, value: '', error: '' }));
  }

  if (checking || !session) return <SessionStatus error={sessionError} onRetry={retrySession} />;

  const purchaseForm = (
    <View testID="budget-purchase-form" style={[styles.card, wide && styles.formColumn]}>
      <Text style={styles.kicker}>{form.id ? 'MAKE A CORRECTION' : 'KEEP IT ALL TOGETHER'}</Text>
      <Text style={styles.sectionTitle}>{form.id ? 'Edit purchase' : 'Add a purchase'}</Text>
      <Text style={styles.body}>Record what you paid for food, from a coffee to your weekly shop.</Text>
      <TextField label="Description" placeholder="What did you buy?" value={form.description}
        onChangeText={value => change('description', value)} error={form.errors.description} editable={!disabled} maxLength={200} />
      <TextField label="Amount (€)" placeholder="0.00" value={form.amount} onChangeText={value => change('amount', value)}
        error={form.errors.amount} keyboardType="decimal-pad" editable={!disabled} />
      <TextField label="Purchase date (YYYY-MM-DD)" value={form.date} placeholder="YYYY-MM-DD"
        onChangeText={value => change('date', value)} error={form.errors.date} autoCapitalize="none" autoCorrect={false}
        keyboardType="numbers-and-punctuation" editable={!disabled} maxLength={10} />
      <Text style={styles.caption}>Use a calendar date, for example {today}. Amounts may use a decimal point or comma.</Text>
      {isDateOnly(form.date.trim()) && weekOf(form.date.trim()) !== week ?
        <Text style={styles.notice}>This purchase falls outside the selected week. Find it in the week containing {displayDate(form.date.trim())}.</Text> : null}
      <Button title={budget.saving ? 'Saving changes...' : form.id ? 'Save purchase changes' : 'Add purchase'} onPress={savePurchase} disabled={disabled} />
      {form.id ? <Button title="Cancel editing" variant="secondary" onPress={() => setDraft(newDraft(draftOwner, week, defaultDate))} disabled={budget.saving || loggingOut} /> : null}
      <View style={styles.tip}><Text style={styles.tipTitle}>Purchases, not portions</Text>
        <Text style={styles.body}>Your budget tracks actual money spent. Food logging and nutrition stay separate.</Text></View>
    </View>
  );
  const purchaseList = (
    <View testID="budget-purchase-list" style={[styles.card, wide && styles.listColumn]}>
      <View style={styles.sectionHeading}><View style={styles.shrink}>
        <Text style={styles.sectionTitle}>{week === thisWeek ? "This week's purchases" : 'Selected week purchases'}</Text>
        <Text style={styles.body}>{displayDate(week)} – {displayDate(shiftDate(week, 6)!)}</Text>
      </View><View style={styles.count}><Text style={styles.countText}>{budget.purchases.length} {budget.purchases.length === 1 ? 'purchase' : 'purchases'}</Text></View></View>
      {budget.purchases.length === 0 ? <View style={styles.empty}>
        <View style={styles.emptyMark}><Text style={styles.emptySymbol}>€</Text></View>
        <Text style={styles.emptyTitle}>A fresh page for the week</Text>
        <Text style={styles.emptyBody}>No purchases recorded for these dates. Add your first food purchase to see your spending take shape.</Text>
      </View> : budget.purchases.map(item => {
        const confirming = confirmation.owner === budget.owner && confirmation.id === item.id;
        return <View key={item.id} style={styles.purchaseRow}>
          <View style={styles.purchaseHeading}><View style={styles.shrink}>
            <Text style={styles.purchaseTitle}>{item.description}</Text><Text style={styles.caption}>{displayDate(item.purchased_on)}</Text>
          </View><Text style={styles.purchaseAmount}>{euros(item.amount_cents)}</Text></View>
          {confirming ? <View style={styles.deleteBox}>
            <Text style={styles.deleteTitle}>Delete “{item.description}”?</Text>
            <Text style={styles.body}>This removes the purchase and updates your weekly spending.</Text>
            <View style={styles.actions}><View style={styles.action}><Button title="Keep purchase" variant="secondary" disabled={disabled}
              onPress={() => setConfirmation({ owner: '', id: '' })} /></View>
              <View style={styles.action}><Button title="Delete purchase" disabled={disabled} onPress={() => {
                if (disabled) return;
                void budget.remove(item.id, () => {
                  setConfirmation({ owner: '', id: '' });
                  if (form.id === item.id) setDraft(newDraft(draftOwner, week, defaultDate));
                });
              }} /></View></View>
          </View> : <View style={styles.actions}>
            <View style={styles.action}><Button title="Edit" variant="secondary" onPress={() => edit(item)} disabled={disabled} /></View>
            <View style={styles.action}><Button title="Delete" variant="secondary" onPress={() => setConfirmation({ owner: budget.owner, id: item.id })} disabled={disabled} /></View>
          </View>}
        </View>;
      })}
    </View>
  );
  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : Platform.OS === 'android' ? 'height' : undefined} keyboardVerticalOffset={88}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.container, width < 500 && styles.narrow]}>
        <View style={styles.pageHeading}><View style={styles.shrink}>
          <Text style={styles.kicker}>EAT WELL. SPEND WITH INTENTION.</Text>
          <Text style={styles.title}>Food budget</Text>
          <Text style={styles.body}>A clearer view of what your food really costs.</Text>
        </View><View style={styles.navigation}><Button title="Dashboard" variant="secondary" onPress={() => router.navigate('/dashboard')} disabled={loggingOut} /></View></View>
        <View style={styles.rouletteEntry}>
          <View style={styles.shrink}><Text style={styles.smallTitle}>Need to track your BMR?</Text>
            <Text style={styles.caption}>Try the BMR calculator to calculate your daily calorie needs.</Text></View>
          <Button title="BMR Calculator" variant="secondary" disabled={loggingOut || budget.saving} onPress={() => router.push('/bmrcalculator')} />
        </View>
        <View style={styles.rouletteEntry}>
          <View style={styles.shrink}><Text style={styles.smallTitle}>A little room for a reward?</Text>
            <Text style={styles.caption}>Try Treat Roulette with your current week&apos;s balance. Get an estimated treat suggestion or choose to save.</Text></View>
          <Button title="Spin Your Savings" variant="secondary" disabled={loggingOut || budget.saving} onPress={() => router.push('/treat-roulette')} />
        </View>
        
        <View style={[styles.weekCard, wide && styles.weekCardWide]}>
          <View style={styles.weekTitle}><Text style={styles.kicker}>{week === thisWeek ? 'CURRENT WEEK' : week === shiftDate(thisWeek, -7) ? 'PREVIOUS WEEK' : week < thisWeek ? 'PAST WEEK' : 'FUTURE WEEK'}</Text>
            <Text style={styles.weekRange}>{displayDate(week)} – {displayDate(shiftDate(week, 6)!)}</Text><Text style={styles.caption}>Monday to Sunday</Text></View>
          <View style={[styles.actions, wide && styles.weekActionsWide]}>
            <View style={styles.action}><Button title="Previous week" variant="secondary" disabled={navigatingDisabled || !previous || !weekOf(previous)} onPress={() => previous && selectWeek(previous)} /></View>
            <View style={styles.action}><Button title="Next week" variant="secondary" disabled={navigatingDisabled || !next || !weekOf(next)} onPress={() => next && selectWeek(next)} /></View>
            {week !== thisWeek ? <View style={styles.action}><Button title="Current week" variant="secondary" disabled={navigatingDisabled} onPress={() => selectWeek(thisWeek)} /></View> : null}
          </View>
        </View>
        <View style={styles.toolbar}><Text style={[styles.caption, styles.shrink]}>Your weekly target repeats every week. Past weeks use your current target, not historical snapshots.</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Refresh budget"
            accessibilityState={{ disabled: budget.loading || budget.saving || loggingOut }}
            disabled={budget.loading || budget.saving || loggingOut} onPress={budget.refresh}
            style={({ pressed }) => [styles.refreshAction, pressed && styles.refreshPressed]}>
            <Text style={[styles.refreshText, (budget.loading || budget.saving || loggingOut) && styles.refreshDisabled]}>Refresh</Text>
          </Pressable></View>
        {budget.error ? <View style={styles.errorBox}><Text style={styles.error} accessibilityRole="alert">{budget.error}</Text>
          {budget.needsReload && !budget.loading ? <View style={styles.retryAction}><Button title="Retry loading budget" onPress={budget.refresh} disabled={budget.saving || loggingOut} /></View> : null}
        </View> : null}
        {budget.message ? <Text style={styles.success} accessibilityLiveRegion="polite">{budget.message}</Text> : null}
        {budget.loading || (!budget.loaded && !budget.error) ? <View style={styles.loading}><Text style={styles.body}>Loading purchases and weekly budget...</Text></View> : null}
        {budget.loaded && !budget.loading && budget.summary ? <>
          <BudgetOverview summary={budget.summary} compact={compact} currentWeek={week === thisWeek} />
          <View style={[styles.budgetSettings, compact && styles.verticalSection]}>
            <View style={styles.shrink}><Text style={styles.smallTitle}>Your repeating weekly target</Text><Text style={styles.caption}>Changes apply to every week, including past comparisons.</Text></View>
            {!editingBudget ? <View style={styles.navigation}><Button title={budget.summary.weekly_budget_cents === null ? 'Set weekly budget' : 'Edit weekly budget'} variant="secondary" onPress={openBudget} disabled={disabled} /></View> : null}
            {editingBudget ? <View style={styles.budgetForm}>
              <TextField label="Weekly budget (€)" value={budgetDraft.value} onChangeText={value => setBudgetDraft({ ...budgetDraft, value, error: '' })}
                keyboardType="decimal-pad" placeholder="0.00" error={budgetDraft.error} editable={!disabled} />
              <View style={styles.actions}><View style={styles.action}><Button title="Save weekly budget" onPress={saveBudget} disabled={disabled} /></View>
                <View style={styles.action}><Button title="Cancel budget edit" variant="secondary" onPress={() => setBudgetDraft({ owner: '', open: false, value: '', error: '' })} disabled={disabled} /></View></View>
            </View> : null}
          </View>
          <View testID={wide ? 'budget-columns' : 'budget-stacked'} style={[styles.content, wide && styles.columns]}>
            {wide ? <>{purchaseList}{purchaseForm}</> : <>{purchaseForm}{purchaseList}</>}
          </View>
        </> : null}
        <View style={styles.footer}><Text style={[styles.caption, styles.shrink]}>Your purchases and budget are private to your account.</Text>
          <View style={styles.navigation}><Button title={loggingOut ? 'Logging out...' : 'Log out'} variant="secondary" onPress={handleLogout} disabled={loggingOut} /></View></View>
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
  rouletteEntry: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 16, padding: 18, borderRadius: 14, backgroundColor: '#eaf1e9' },
  weekCard: { borderRadius: 14, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, padding: 18, gap: 18 },
  weekCardWide: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  weekActionsWide: { maxWidth: 560, flex: 1 },
  weekTitle: { gap: 5 },
  weekRange: { color: colors.text, fontSize: 19, fontWeight: '600', lineHeight: 27 },
  toolbar: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, alignItems: 'center' },
  refreshAction: { minHeight: 44, paddingHorizontal: 8, justifyContent: 'center', borderRadius: 6 },
  refreshPressed: { backgroundColor: '#eaf1e9' },
  refreshText: { color: colors.primary, textDecorationLine: 'underline', fontSize: 13, fontWeight: '600' },
  refreshDisabled: { opacity: 0.5 },
  retryAction: { alignSelf: 'flex-start', maxWidth: '100%' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  action: { flexGrow: 1, flexBasis: 120, minWidth: 0 },
  loading: { padding: 24, borderRadius: 14, backgroundColor: colors.surface },
  content: { gap: 20, alignItems: 'stretch' },
  columns: { flexDirection: 'row', alignItems: 'flex-start' },
  card: { backgroundColor: colors.surface, borderRadius: 16, borderWidth: 1, borderColor: colors.border, padding: 20, gap: 16, minWidth: 0 },
  listColumn: { flex: 1 },
  formColumn: { flexGrow: 1, flexShrink: 1, flexBasis: 360, maxWidth: 440 },
  sectionTitle: { color: colors.text, fontSize: 21, fontWeight: '700', lineHeight: 28 },
  smallTitle: { color: colors.text, fontSize: 16, fontWeight: '600', marginBottom: 5 },
  sectionHeading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 },
  count: { borderRadius: 20, backgroundColor: '#edf3ed', paddingHorizontal: 12, paddingVertical: 7 },
  countText: { color: colors.primary, fontSize: 12, fontWeight: '600' },
  budgetSettings: { borderRadius: 14, padding: 18, backgroundColor: '#eaf1e9', flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 16 },
  verticalSection: { flexDirection: 'column', alignItems: 'stretch' },
  budgetForm: { width: '100%', maxWidth: 440, gap: 12 },
  purchaseRow: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 18, gap: 14 },
  purchaseHeading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 14 },
  purchaseTitle: { color: colors.text, fontSize: 16, fontWeight: '600', lineHeight: 23, marginBottom: 5 },
  purchaseAmount: { color: colors.text, fontSize: 19, fontWeight: '700', fontVariant: ['tabular-nums'], flexShrink: 1 },
  empty: { alignItems: 'center', paddingVertical: 30, gap: 12 },
  emptyMark: { width: 56, height: 56, borderRadius: 18, backgroundColor: '#edf3ed', alignItems: 'center', justifyContent: 'center' },
  emptySymbol: { color: colors.primary, fontSize: 28, fontWeight: '600' },
  emptyTitle: { color: colors.text, fontSize: 19, fontWeight: '600', textAlign: 'center' },
  emptyBody: { color: colors.muted, fontSize: 14, lineHeight: 22, textAlign: 'center', maxWidth: 360 },
  tip: { padding: 14, borderRadius: 10, backgroundColor: colors.background, gap: 5, marginTop: 4 },
  tipTitle: { color: colors.primary, fontSize: 13, fontWeight: '600' },
  notice: { color: colors.primary, fontSize: 13, lineHeight: 20 },
  deleteBox: { backgroundColor: '#fff1ed', borderRadius: 10, padding: 14, gap: 12 },
  deleteTitle: { color: colors.error, fontSize: 15, fontWeight: '600', lineHeight: 22 },
  errorBox: { padding: 16, borderRadius: 12, borderWidth: 1, borderColor: '#e8c7c1', backgroundColor: '#fff1ed', gap: 12 },
  error: { color: colors.error, fontSize: 14, lineHeight: 21 },
  success: { color: colors.success, fontSize: 14, lineHeight: 21 },
  footer: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 16, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 20 },
});
