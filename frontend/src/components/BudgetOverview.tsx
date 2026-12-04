import { StyleSheet, Text, View } from 'react-native';
import { colors, radii, spacing } from '../constants/theme';
import { budgetUsage, euros, WeeklyBudget } from '../lib/budget';

type Props = { summary: WeeklyBudget; compact?: boolean; currentWeek?: boolean; banner?: boolean };
export default function BudgetOverview({ summary, compact = false, currentWeek = true, banner = false }: Props) {
  const { percent, fill } = budgetUsage(summary);
  const unset = summary.weekly_budget_cents === null;
  const over = summary.over_budget === true;
  const metrics = [
    { label: 'Weekly budget', amount: unset ? 'Not set' : euros(summary.weekly_budget_cents!), hint: 'Your target repeats every week' },
    { label: currentWeek ? 'Spent this week' : 'Spent in selected week', amount: euros(summary.total_spent_cents), hint: 'Money paid for food purchases' },
    { label: 'Remaining budget', amount: unset ? 'Not set' : euros(summary.remaining_budget_cents!),
      hint: unset ? 'Add a target to see your balance' : over ? 'Above your weekly target' : 'Available against your target' },
  ];
  if (banner) return <View testID="budget-overview-compact" style={[styles.hero, styles.banner, over && styles.heroOver]}>
    <View style={styles.headingRow}><Text style={styles.eyebrow}>WEEKLY FOOD BUDGET</Text>
      <View style={styles.badge}><Text style={styles.badgeText}>{unset ? 'Budget not set' : over ? 'Over budget' : 'Within budget'}</Text></View>
    </View>
    <View style={styles.bannerRow}>
      <View style={styles.balanceBlock}>
        <Text style={styles.bannerAmount} numberOfLines={1} adjustsFontSizeToFit>{unset ? 'Not set' : euros(summary.weekly_budget_cents!)}</Text>
        <Text style={styles.inlineLabel}>{unset ? 'Set a repeating weekly target' : 'Your weekly target'}</Text>
      </View>
      <View style={styles.bannerMetrics}>
        <View style={styles.bannerMetric}><Text style={styles.inlineLabel}>{currentWeek ? 'Spent this week' : 'Spent in selected week'}</Text>
          <Text style={styles.inlineAmount} numberOfLines={1} adjustsFontSizeToFit>{euros(summary.total_spent_cents)}</Text></View>
        <View style={styles.bannerMetric}><Text style={styles.inlineLabel}>{over ? 'Over budget by' : 'Remaining budget'}</Text>
          <Text style={styles.inlineAmount} numberOfLines={1} adjustsFontSizeToFit>{unset ? 'Not set' : euros(Math.abs(summary.remaining_budget_cents!))}</Text></View>
      </View>
    </View>
    <View style={styles.progressHeading}><Text style={styles.progressText}>Actual purchase spending</Text><Text style={styles.progressText}>{percent === null ? 'Set a budget to see usage' : summary.weekly_budget_cents === 0 ? 'Zero weekly budget' : `${percent}% used`}</Text></View>
    <View accessibilityRole="progressbar" accessibilityLabel="Weekly budget usage" accessibilityValue={percent === null ? { text: 'Budget not set' } :
      { min: 0, max: 100, now: fill, text: `${euros(summary.total_spent_cents)} spent of ${euros(summary.weekly_budget_cents!)} budget` }} style={styles.track}>
      <View style={[styles.fill, { width: `${fill}%` }, over && styles.fillOver]} />
    </View>
  </View>;
  return (
    <View style={styles.overview} testID={compact ? 'budget-overview-compact' : 'budget-overview-full'}>
      <View style={[styles.hero, compact && styles.heroCompact, over && styles.heroOver]}>
        <View style={styles.headingRow}>
          {!compact ? <Text style={styles.eyebrow}>{unset ? 'MAKE ROOM FOR YOUR GOALS' : over ? 'TIME TO REBALANCE' : 'YOUR WEEK, IN BALANCE'}</Text> : null}
          <View style={styles.badge}><Text style={styles.badgeText}>{unset ? 'Budget not set' : over ? 'Over budget' : 'Within budget'}</Text></View>
        </View>
        <Text style={[styles.heroLabel, compact && styles.heroLabelCompact]}>{unset ? 'Give your food spending a plan' : over ? 'Over budget by' : currentWeek ? 'Left to spend this week' : 'Remaining against target'}</Text>
        {unset ? <Text style={[styles.unsetTitle, compact && styles.unsetCompact]}>Set a repeating weekly target</Text> :
          <Text style={[styles.heroAmount, compact && styles.amountCompact]} numberOfLines={1} adjustsFontSizeToFit>{euros(Math.abs(summary.remaining_budget_cents!))}</Text>}
        {!compact ? <Text style={styles.heroHint}>{unset ? 'Set a weekly budget below. Your purchases are already being tracked.' :
          over ? 'Every purchase is recorded. Adjust your plan or keep an eye on the rest of the week.' : 'A little awareness goes a long way. Keep your purchases together here.'}</Text> : null}
        {compact ? <View style={[styles.inlineMetrics, styles.inlineMetricsCompact]}>
          {metrics.slice(0, 2).map(metric => <View key={metric.label} style={styles.inlineMetric}>
            <Text style={styles.inlineLabel}>{metric.label}</Text>
            <Text style={styles.inlineAmount} numberOfLines={1} adjustsFontSizeToFit>{metric.amount}</Text>
          </View>)}
        </View> : null}
        <View style={[styles.progressHeading, compact && styles.progressHeadingCompact]}>
          <Text style={styles.progressText}>Actual purchase spending</Text>
          <Text style={styles.progressText}>{percent === null ? 'Set a budget to see usage' : summary.weekly_budget_cents === 0 ? 'Zero weekly budget' : `${percent}% used`}</Text>
        </View>
        <View accessibilityRole="progressbar" accessibilityLabel="Weekly budget usage"
          accessibilityValue={percent === null ? { text: 'Budget not set' } :
            { min: 0, max: 100, now: fill, text: `${euros(summary.total_spent_cents)} spent of ${euros(summary.weekly_budget_cents!)} budget` }} style={styles.track}>
          <View style={[styles.fill, { width: `${fill}%` }, over && styles.fillOver]} />
        </View>
      </View>
      {!compact ? <View style={styles.metrics}>
        {metrics.map((metric, index) => <View key={metric.label} style={styles.metric}>
          <Text style={styles.metricLabel}>{metric.label}</Text>
          <Text style={[styles.metricAmount, index === 2 && over && styles.negative]} numberOfLines={1} adjustsFontSizeToFit>{metric.amount}</Text>
          <Text style={styles.metricHint}>{metric.hint}</Text>
        </View>)}
      </View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  banner: { flex: 1, padding: 24, gap: 12, backgroundColor: colors.navy },
  bannerRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 20 },
  balanceBlock: { flexGrow: 1, flexShrink: 1, flexBasis: 180, minWidth: 0, gap: 4 },
  bannerAmount: { color: colors.onDark, fontSize: 40, lineHeight: 48, fontWeight: '700', fontVariant: ['tabular-nums'] },
  bannerMetrics: { flexGrow: 1, flexShrink: 1, flexBasis: 260, maxWidth: '100%', flexDirection: 'row', flexWrap: 'wrap', gap: 20 },
  bannerMetric: { flex: 1, minWidth: 0, gap: 8, paddingLeft: 16, borderLeftWidth: 1, borderLeftColor: colors.onDarkBorder },
  overview: { gap: 14 },
  hero: { backgroundColor: colors.navySurface, padding: spacing.xl, borderRadius: radii.card, gap: 12 },
  heroCompact: { padding: 20, gap: 8 },
  heroOver: { backgroundColor: colors.errorDark },
  headingRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  eyebrow: { fontSize: 11, letterSpacing: 1.4, fontWeight: '700', color: colors.onDarkMuted, flexShrink: 1 },
  badge: { backgroundColor: colors.onDarkBadge, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 20, alignSelf: 'flex-start' },
  badgeText: { color: colors.primaryText, fontSize: 12, fontWeight: '600' },
  heroLabel: { color: colors.onDarkMuted, fontSize: 16, marginTop: 8 },
  heroLabelCompact: { marginTop: 0 },
  inlineMetricsCompact: { marginTop: 0, paddingTop: 10 },
  progressHeadingCompact: { marginTop: 4 },
  heroAmount: { color: colors.primaryText, fontSize: 46, fontWeight: '700', fontVariant: ['tabular-nums'] },
  amountCompact: { fontSize: 38 },
  unsetTitle: { color: colors.primaryText, fontSize: 27, lineHeight: 34, fontWeight: '700' },
  unsetCompact: { fontSize: 23, lineHeight: 29 },
  heroHint: { color: colors.onDarkMuted, fontSize: 14, lineHeight: 21, maxWidth: 650 },
  inlineMetrics: { flexDirection: 'row', flexWrap: 'wrap', gap: 14, borderTopWidth: 1, borderTopColor: colors.onDarkBorder, paddingTop: 12, marginTop: 4 },
  inlineMetric: { flex: 1, minWidth: 0, gap: 5 },
  inlineLabel: { color: colors.onDarkMuted, fontSize: 12, lineHeight: 18 },
  inlineAmount: { color: colors.primaryText, fontSize: 23, fontWeight: '600', fontVariant: ['tabular-nums'] },
  progressHeading: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8, marginTop: 12 },
  progressText: { color: colors.onDarkMuted, fontSize: 12, fontWeight: '600' },
  track: { height: 9, borderRadius: 8, backgroundColor: colors.onDarkBorder, overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: colors.accent, borderRadius: 8 },
  fillOver: { backgroundColor: colors.onDark },
  metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  metric: { flexGrow: 1, flexBasis: 180, minWidth: 0, backgroundColor: colors.surface, padding: 20, borderRadius: 14,
    borderColor: colors.border, borderWidth: 1, gap: 8 },
  metricLabel: { color: colors.muted, fontSize: 13, fontWeight: '600' },
  metricAmount: { color: colors.text, fontSize: 27, fontWeight: '700', fontVariant: ['tabular-nums'] },
  metricHint: { color: colors.muted, fontSize: 12, lineHeight: 18 },
  negative: { color: colors.error },
});
