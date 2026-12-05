import { useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, type TextInput, useWindowDimensions, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import Button from '../components/Button';
import IconButton from '../components/IconButton';
import TextField from '../components/TextField';
import SessionStatus from '../components/SessionStatus';
import BudgetOverview from '../components/BudgetOverview';
import IconBadge from '../components/IconBadge';
import { colors, spacing, surfaces, typography } from '../constants/theme';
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
  const scrollRef = useRef<ScrollView>(null);
  const descriptionRef = useRef<TextInput>(null);
  const contentY = useRef(0);
  const formStackY = useRef(0);
  const params = useLocalSearchParams<{ week?: string | string[] }>();
  const { width, fontScale } = useWindowDimensions();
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
    scrollRef.current?.scrollTo({ y: contentY.current + formStackY.current, animated: false });
    descriptionRef.current?.focus();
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

  const focusPurchase = () => {
    scrollRef.current?.scrollTo({ y: contentY.current + formStackY.current, animated: false });
    descriptionRef.current?.focus();
  };
  const purchaseForm = (
    <View testID="budget-purchase-form" style={styles.card}>
      <View style={styles.sectionHeading}><IconBadge name="add-outline" small />
        <Text accessibilityRole="header" style={styles.sectionTitle}>{form.id ? 'Edit purchase' : 'Add a purchase'}</Text></View>
      <TextField inputRef={descriptionRef} label="Description" placeholder="e.g. Groceries, lunch, coffee" value={form.description}
        onChangeText={value => change('description', value)} error={form.errors.description} editable={!disabled} maxLength={200} />
      <View style={styles.fieldRow}>
        <View style={styles.fieldCell}><TextField label="Amount (€)" placeholder="0.00" value={form.amount} onChangeText={value => change('amount', value)}
          error={form.errors.amount} keyboardType="decimal-pad" editable={!disabled} /></View>
        <View style={styles.fieldCell}><TextField label="Purchase date (YYYY-MM-DD)" value={form.date} placeholder="YYYY-MM-DD"
          onChangeText={value => change('date', value)} error={form.errors.date} autoCapitalize="none" autoCorrect={false}
          keyboardType="numbers-and-punctuation" editable={!disabled} maxLength={10} /></View>
      </View>
      {isDateOnly(form.date.trim()) && weekOf(form.date.trim()) !== week ?
        <Text style={styles.notice}>This purchase falls outside the selected week. Find it in the week containing {displayDate(form.date.trim())}.</Text> : null}
      <Button icon={form.id ? 'checkmark-outline' : 'add-outline'} title={budget.saving ? 'Saving changes...' : form.id ? 'Save purchase changes' : 'Add purchase'} onPress={savePurchase} disabled={disabled} />
      {form.id ? <Button title="Cancel editing" variant="secondary" onPress={() => setDraft(newDraft(draftOwner, week, defaultDate))} disabled={budget.saving || loggingOut} /> : null}
    </View>
  );
  const purchaseList = (
    <View testID="budget-purchase-list" style={styles.card}>
      <View style={styles.sectionHeading}><IconBadge name="receipt-outline" small />
        <Text accessibilityRole="header" style={[styles.sectionTitle, styles.shrink]}>{week === thisWeek ? "This week's purchases" : 'Selected week purchases'}</Text>
        <View style={styles.count}><Text style={styles.countText}>{budget.purchases.length} {budget.purchases.length === 1 ? 'purchase' : 'purchases'}</Text></View>
      </View>
      {budget.purchases.length === 0 ? <View style={styles.empty}>
        <IconBadge name="basket-outline" />
        <Text style={styles.emptyTitle}>A fresh page for the week</Text>
        <Text style={styles.emptyBody}>No purchases recorded for these dates. Add your first food purchase to start tracking your spending.</Text>
        <Button title="Add your first purchase" variant="quiet" disabled={disabled} onPress={focusPurchase} />
      </View> : <View>
        {wide ? <View style={styles.tableHeading}><Text style={[styles.caption, styles.shrink]}>PURCHASE</Text><Text style={styles.caption}>AMOUNT</Text><View style={styles.rowActions} /></View> : null}
        {budget.purchases.map(item => {
          const confirming = confirmation.owner === budget.owner && confirmation.id === item.id;
          return <View key={item.id} style={styles.purchaseRow}>
            <View style={styles.purchaseLine}>
              {wide ? <IconBadge name="bag-handle-outline" small /> : null}
              <View style={styles.shrink}><Text style={styles.purchaseTitle}>{item.description}</Text><Text style={styles.caption}>{displayDate(item.purchased_on)}</Text></View>
              <Text style={styles.purchaseAmount}>{euros(item.amount_cents)}</Text>
              {!confirming ? <View style={styles.rowActions}>
                <IconButton title="Edit" accessibilityLabel={`Edit ${item.description}`} icon="create-outline" onPress={() => edit(item)} disabled={disabled} />
                <IconButton title="Delete" accessibilityLabel={`Delete ${item.description}`} icon="trash-outline" onPress={() => setConfirmation({ owner: budget.owner, id: item.id })} disabled={disabled} />
              </View> : null}
            </View>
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
            </View> : null}
          </View>;
        })}
      </View>}
    </View>
  );
  const budgetSettings = budget.summary ? (
    <View style={styles.card}>
      <View style={styles.sectionHeading}><IconBadge name="locate-outline" small /><Text style={[styles.smallTitle, styles.shrink]}>Your weekly plan</Text>
        {!editingBudget ? <IconButton title={budget.summary.weekly_budget_cents === null ? 'Set weekly budget' : 'Edit weekly budget'} icon="create-outline" variant="secondary" onPress={openBudget} disabled={disabled} /> : null}
      </View>
      <Text style={styles.caption}>{wide ? 'Your weekly target repeats every week, including past comparisons. Past weeks use your current target, not historical snapshots.' : 'Repeats every week, including past comparisons.'}</Text>
      {editingBudget ? <View style={styles.budgetForm}>
        <TextField label="Weekly budget (€)" value={budgetDraft.value} onChangeText={value => setBudgetDraft({ ...budgetDraft, value, error: '' })}
          keyboardType="decimal-pad" placeholder="0.00" error={budgetDraft.error} editable={!disabled} />
        <View style={styles.actions}><View style={styles.action}><Button title="Save weekly budget" onPress={saveBudget} disabled={disabled} /></View>
          <View style={styles.action}><Button title="Cancel budget edit" variant="secondary" onPress={() => setBudgetDraft({ owner: '', open: false, value: '', error: '' })} disabled={disabled} /></View></View>
      </View> : null}
      {wide ? <View style={styles.savingsShortcut}>
        <View style={styles.sectionHeading}><IconBadge name="gift-outline" small /><View style={styles.shrink}>
          <Text style={styles.smallTitle}>Spin Your Savings</Text><Text style={styles.caption}>Treat ideas for your current week’s balance.</Text>
        </View><IconButton title="Spin Your Savings" icon="arrow-forward-outline" onPress={() => router.push('/treat-roulette')} disabled={loggingOut || budget.saving} /></View>
      </View> : null}
    </View>
  ) : null;
  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : Platform.OS === 'android' ? 'height' : undefined} keyboardVerticalOffset={88}>
      <ScrollView ref={scrollRef} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.container, width < 500 && styles.narrow]}>
        <View style={styles.pageHeading}>
          <View style={styles.headingCopy}><IconBadge name="wallet-outline" /><View style={styles.shrink}>
            <Text accessibilityRole="header" style={styles.title}>Food budget</Text>
            <Text style={styles.body}>Stay on track with your food spending.</Text>
          </View></View>
          <View style={styles.weekActions}><Button title="Food Log" icon="restaurant-outline" onPress={() => router.push('/food-log')} disabled={loggingOut || budget.saving} />
            {!wide ? <IconButton title="Add a purchase" icon="add-outline" variant="secondary" onPress={focusPurchase} disabled={disabled} /> : null}</View>
        </View>
        <View style={styles.weekBar}>
          <View style={styles.weekTitle}><Text style={styles.kicker}>{week === thisWeek ? 'CURRENT WEEK' : week === shiftDate(thisWeek, -7) ? 'PREVIOUS WEEK' : week < thisWeek ? 'PAST WEEK' : 'FUTURE WEEK'}</Text>
            <Text style={styles.weekRange}>{displayDate(week)} – {displayDate(shiftDate(week, 6)!)}</Text></View>
          <View style={styles.weekActions}>
            <IconButton title="Previous week" icon="chevron-back" variant="secondary" disabled={navigatingDisabled || !previous || !weekOf(previous)} onPress={() => previous && selectWeek(previous)} />
            <IconButton title="Next week" icon="chevron-forward" variant="secondary" disabled={navigatingDisabled || !next || !weekOf(next)} onPress={() => next && selectWeek(next)} />
            <IconButton title="Refresh" accessibilityLabel="Refresh budget" icon="refresh-outline" variant="quiet" onPress={budget.refresh} disabled={budget.loading || budget.saving || loggingOut} />
            {week !== thisWeek ? <Button title="Current week" variant="secondary" disabled={navigatingDisabled} onPress={() => selectWeek(thisWeek)} /> : null}
          </View>
        </View>
        {budget.error ? <View style={styles.errorBox}><Text style={styles.error} accessibilityRole="alert">{budget.error}</Text>
          {budget.needsReload && !budget.loading ? <Button title="Retry loading budget" onPress={budget.refresh} disabled={budget.saving || loggingOut} /> : null}
        </View> : null}
        {budget.message ? <Text style={styles.success} accessibilityLiveRegion="polite">{budget.message}</Text> : null}
        {budget.loading || (!budget.loaded && !budget.error) ? <View style={styles.loading}><Text style={styles.body}>Loading purchases and weekly budget...</Text></View> : null}
        {budget.loaded && !budget.loading && budget.summary ? <>
          <View style={[styles.overviewRow, wide && styles.columns]}>
            <View style={wide && styles.summaryColumn}><BudgetOverview summary={budget.summary} banner currentWeek={week === thisWeek} /></View>
            <View style={wide && styles.managementColumn}>{budgetSettings}</View>
          </View>
          <View onLayout={event => { contentY.current = event.nativeEvent.layout.y; }} testID={wide ? 'budget-columns' : 'budget-stacked'} style={[styles.content, wide && styles.columns]}>
            {wide ? <><View style={styles.summaryColumn}>{purchaseList}</View><View style={styles.managementColumn} onLayout={event => { formStackY.current = event.nativeEvent.layout.y; }}>{purchaseForm}</View></> : <><View style={styles.fullWidth} onLayout={event => { formStackY.current = event.nativeEvent.layout.y; }}>{purchaseForm}</View>{purchaseList}</>}

          </View>
        </> : null}
        {!wide || !budget.loaded || budget.loading || !budget.summary ? <View style={styles.mobileSavings}><View style={styles.headingCopy}><IconBadge name="gift-outline" small /><View style={styles.shrink}><Text style={styles.smallTitle}>Spin Your Savings</Text><Text style={styles.caption}>Treat ideas for your current week’s balance.</Text></View></View><IconButton title="Spin Your Savings" icon="arrow-forward-outline" onPress={() => router.push('/treat-roulette')} disabled={loggingOut || budget.saving} /></View> : null}
        <View style={styles.footer}><Text style={[styles.caption, styles.shrink]}>Your purchases and budget are private to your account. Purchases and food portions are logged separately.</Text>
          <Button title="BMR Calculator" icon="calculator-outline" variant="quiet" disabled={loggingOut || budget.saving} onPress={() => router.push('/bmrcalculator')} />
          <Button title={loggingOut ? 'Logging out...' : 'Log out'} variant="quiet" onPress={handleLogout} disabled={loggingOut} /></View>
        {logoutError ? <Text style={styles.error} accessibilityRole="alert">{logoutError}</Text> : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  container: { ...surfaces.page, gap: 20 },
  narrow: { padding: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.lg },
  pageHeading: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 16 },
  headingCopy: { flexDirection: 'row', alignItems: 'center', flexGrow: 1, flexShrink: 1, gap: spacing.lg, minWidth: 0 },
  shrink: { flex: 1, minWidth: 0 },
  title: { ...typography.title, color: colors.text },
  body: { ...typography.body, color: colors.muted },
  caption: { ...typography.caption, color: colors.muted },
  kicker: { ...typography.eyebrow, color: colors.primary },
  weekBar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  weekTitle: { gap: 2, flexGrow: 1, flexShrink: 1 },
  weekRange: { color: colors.text, fontSize: 15, fontWeight: '600', lineHeight: 23 },
  weekActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
  overviewRow: { gap: 20, alignItems: 'stretch' },
  columns: { flexDirection: 'row' },
  summaryColumn: { flex: 1.65, minWidth: 0 },
  managementColumn: { flex: 1, minWidth: 0 },
  card: { ...surfaces.card, padding: 20 },
  smallTitle: { color: colors.text, fontSize: 16, fontWeight: '700', lineHeight: 23 },
  savingsShortcut: { marginTop: 2, paddingTop: 12, borderTopWidth: 1, borderTopColor: colors.border },
  budgetForm: { gap: 12 },
  content: { gap: 20, alignItems: 'stretch' },
  fullWidth: { width: '100%' },
  mobileSavings: { flexDirection: 'row', alignItems: 'center', padding: 12, backgroundColor: colors.surfaceMuted, borderRadius: 12, gap: 8 },
  sectionTitle: { ...typography.section, color: colors.text },
  sectionHeading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 },
  count: { borderRadius: 20, backgroundColor: colors.surfaceMuted, paddingHorizontal: 10, paddingVertical: 6 },
  countText: { color: colors.primary, fontSize: 12, fontWeight: '600' },
  fieldRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  fieldCell: { flexGrow: 1, flexShrink: 1, flexBasis: 170, minWidth: 0 },
  tableHeading: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingBottom: 8 },
  purchaseRow: { borderTopWidth: 1, borderTopColor: colors.border, paddingVertical: 9, gap: 10 },
  purchaseLine: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 },
  purchaseTitle: { color: colors.text, fontSize: 15, fontWeight: '600', lineHeight: 22 },
  purchaseAmount: { color: colors.text, fontSize: 17, fontWeight: '700', fontVariant: ['tabular-nums'] },
  rowActions: { flexDirection: 'row', width: 88 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  action: { flexGrow: 1, flexBasis: 130, minWidth: 0 },
  empty: { alignItems: 'center', paddingVertical: 20, gap: 10 },
  emptyTitle: { color: colors.text, fontSize: 18, fontWeight: '600', textAlign: 'center' },
  emptyBody: { color: colors.muted, fontSize: 14, lineHeight: 22, textAlign: 'center', maxWidth: 360 },
  notice: { color: colors.primary, fontSize: 13, lineHeight: 20 },
  deleteBox: { backgroundColor: colors.errorSurface, borderRadius: 10, padding: 14, gap: 12 },
  deleteTitle: { color: colors.error, fontSize: 15, fontWeight: '600', lineHeight: 22 },
  loading: { padding: 20, borderRadius: 14, backgroundColor: colors.surface },
  errorBox: { padding: 16, borderRadius: 12, borderWidth: 1, borderColor: colors.errorBorder, backgroundColor: colors.errorSurface, gap: 12 },
  error: { color: colors.error, fontSize: 14, lineHeight: 21 },
  success: { color: colors.success, fontSize: 14, lineHeight: 21 },
  footer: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 16, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 12 },
});
