import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useRouter } from 'expo-router';
import Button from '../components/Button';
import SessionStatus from '../components/SessionStatus';
import { StrengthChart, WeeklyActivityChart } from '../components/WorkoutProgressCharts';
import IconBadge from '../components/IconBadge';
import { colors, spacing, surfaces, typography } from '../constants/theme';
import { useAuthenticatedSession } from '../hooks/useAuthenticatedSession';
import { useWorkoutProgress } from '../hooks/useWorkoutProgress';
import { completionDate, shortDate, weightLabel } from '../lib/workoutProgress';
import { shiftDate } from '../lib/budget';

export default function WorkoutProgressScreen() {
  const router = useRouter();
  const { session, checking, sessionError, retrySession, logoutError, loggingOut, handleLogout } = useAuthenticatedSession();
  const progress = useWorkoutProgress(session, retrySession);
  const { width, fontScale } = useWindowDimensions();
  const wide = width >= 1000 && fontScale < 1.4;
  const initialChartWidth = wide ? (Math.min(width, 1440) - 88) / 2 - 50 : Math.min(width, 1440) - 82;
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const chartWidth = measuredWidth || initialChartWidth;
  const [selection, setSelection] = useState({ owner: '', name: '', workoutId: '' });
  const exercises = progress.data?.exercises ?? [];
  const exercise = exercises.find(item => selection.owner === progress.owner && item.name === selection.name) ?? exercises[0];
  const points = exercise?.points ?? [];
  const selected = points.find(point => selection.owner === progress.owner && selection.name === exercise?.name &&
    point.workout_id === selection.workoutId) ?? points[points.length - 1];
  const total = progress.weeks.reduce((sum, week) => sum + week.count, 0);
  const thisWeek = progress.weeks[7];
  const best = points.length ? points.reduce((maximum, point) => Math.max(maximum, point.max_weight), 0) : null;

  if (checking || !session) return <SessionStatus error={sessionError} onRetry={retrySession} />;

  return <ScrollView contentContainerStyle={[styles.container, wide && styles.containerWide]}>
    <View style={[styles.hero, wide && styles.heroWide]}>
      <View style={styles.heroHeading}><IconBadge name="stats-chart-outline" inverse /><View style={styles.headingCopy}>
        <Text style={[styles.eyebrow, styles.heroEyebrow]}>YOUR TRAINING</Text><Text accessibilityRole="header" style={styles.title}>Workout Progress</Text>
        <Text style={styles.subtitle}>Completed workouts only. Progress includes your full completed history.</Text>
      </View></View>
      <Button title={progress.loading ? 'Refreshing...' : 'Refresh progress'} tone="inverse" variant="secondary" icon="refresh-outline" onPress={progress.reload} disabled={progress.loading || loggingOut} />
    </View>
    {progress.loading ? <View style={styles.feedback} accessibilityLiveRegion="polite" accessibilityState={{ busy: true }}>
      <ActivityIndicator color={colors.primary} accessibilityLabel="Loading workout progress" />
      <Text style={styles.body}>Loading workout progress...</Text>
    </View> : progress.error ? <View style={styles.card}>
      <Text accessibilityRole="alert" style={styles.error}>{progress.error}</Text>
      <Button title="Retry loading progress" onPress={progress.reload} disabled={loggingOut} />
    </View> : progress.data ? <View style={[styles.grid, wide && styles.gridWide]}
      testID={wide ? 'progress-wide' : 'progress-stacked'}>
      <View style={[styles.card, wide && styles.column]}>
        <View style={styles.sectionTop}>
          <View style={styles.headingCopy}>
            <Text style={styles.eyebrow}>CONSISTENCY</Text>
            <Text accessibilityRole="header" style={styles.cardTitle}>Weekly workout activity</Text>
          </View>
          <Text style={styles.badge}>8 WEEKS</Text>
        </View>
        <View style={styles.metricRow}>
          <Text style={styles.metric}>{total}</Text>
          <View style={styles.headingCopy}>
            <Text style={styles.metricLabel}>completed workouts</Text>
            <Text style={styles.hint}>{shortDate(progress.weeks[0].start)} – {completionDate(shiftDate(thisWeek.start, 6)! + 'T12:00:00')}</Text>
          </View>
        </View>
        <View onLayout={event => setMeasuredWidth(event.nativeEvent.layout.width)}><WeeklyActivityChart weeks={progress.weeks} width={chartWidth} fontScale={fontScale} /></View>
        <View style={styles.note}>
          <Text style={styles.noteTitle}>{thisWeek.count} completed this week</Text>
          <Text style={styles.hint}>Weeks run Monday to Sunday in your local time. The dark blue bar and dot mark the current week.</Text>
        </View>
        {!total ? <Text style={styles.body}>No completed workouts in these eight weeks. Complete a workout to add your first bar.</Text> : null}
      </View>

      <View style={[styles.card, wide && styles.column]}>
        <View style={styles.sectionTop}>
          <View style={styles.headingCopy}>
            <Text style={styles.eyebrow}>STRENGTH</Text>
            <Text accessibilityRole="header" style={styles.cardTitle}>Strength progression</Text>
          </View>
          <Text style={styles.badge}>KG</Text>
        </View>
        <Text style={styles.body}>Your heaviest performed set per completed workout. Template targets are excluded.</Text>
        {exercises.length ? <>
          <Text style={styles.selectorLabel}>Choose an exercise</Text>
          <View style={styles.exerciseOptions}>
            {exercises.map(item => <Pressable key={item.name} accessibilityRole="button"
              accessibilityLabel={'Select exercise ' + item.name} disabled={loggingOut}
              accessibilityState={{ selected: exercise?.name === item.name, disabled: loggingOut }}
              onPress={() => setSelection({ owner: progress.owner, name: item.name, workoutId: '' })}
              style={({ pressed }) => [styles.chip, exercise?.name === item.name && styles.chipSelected, pressed && styles.pressed]}>
              <Text style={[styles.chipText, exercise?.name === item.name && styles.chipTextSelected]}>{exercise?.name === item.name ? `✓ ${item.name}` : item.name}</Text>
            </Pressable>)}
          </View>
          {points.length ? <>
            <View style={styles.strengthMetrics}>
              <View style={styles.headingCopy}><Text style={styles.hint}>Latest session</Text>
                <Text style={styles.weight}>{weightLabel(points[points.length - 1].max_weight)}</Text></View>
              <View style={styles.headingCopy}><Text style={styles.hint}>Best recorded</Text>
                <Text style={styles.weight}>{weightLabel(best!)}</Text></View>
            </View>
            <Text style={styles.hint}>Maximum weight (kg) · Oldest → newest</Text>
            <View onLayout={event => setMeasuredWidth(event.nativeEvent.layout.width)}><StrengthChart points={points} selectedId={selected?.workout_id} width={chartWidth} fontScale={fontScale}
              disabled={loggingOut} onSelect={point => setSelection({
                owner: progress.owner, name: exercise.name, workoutId: point.workout_id,
              })} /></View>
            <Text style={styles.hint}>Tap a point for its exact value. Scroll horizontally to explore longer histories. Each point is one session.</Text>
            {selected ? <View style={styles.note}>
              <Text style={styles.noteTitle}>{completionDate(selected.completed_at)} · {weightLabel(selected.max_weight)}</Text>
              <Button title="View selected workout" variant="secondary" disabled={loggingOut}
                onPress={() => router.push({ pathname: '/workouts', params: { workoutId: selected.workout_id } })} />
            </View> : null}
            {points.length === 1 ? <Text style={styles.body}>One session recorded. Log this exercise in another completed workout to see a trend.</Text> : null}
            {best === 0 ? <Text style={styles.body}>All recorded sets use 0 kg: no external weight. Bodyweight itself is not measured by this graph.</Text> : null}
          </> : <View style={styles.empty}>
            <Text style={styles.noteTitle}>No performed sets for {exercise.name}</Text>
            <Text style={styles.body}>This exercise has no logged weights in completed workouts. Planned template sets do not count.</Text>
          </View>}
        </> : <View style={styles.empty}>
          <Text style={styles.noteTitle}>Your strength history starts with a set.</Text>
          <Text style={styles.body}>Log an exercise and a set, then complete the workout. Your exercises will appear here to compare sessions.</Text>
          <Button title="Open Workouts" onPress={() => router.push('/workouts')} disabled={loggingOut} />
        </View>}
      </View>
    </View> : null}

    <View style={styles.footer}>
      <Text style={styles.hint}>Corrections to completed workouts appear after refreshing.</Text>
      <Button title={loggingOut ? 'Logging out...' : 'Log out'} variant="quiet" onPress={handleLogout} disabled={loggingOut} />
    </View>
    {logoutError ? <Text style={styles.error} accessibilityRole="alert">{logoutError}</Text> : null}
  </ScrollView>;
}

const styles = StyleSheet.create({
  container: { ...surfaces.page, padding: spacing.lg },
  containerWide: { padding: spacing.xxl, paddingBottom: 40 },
  heroEyebrow: { color: colors.onDarkMuted },
  heroWide: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  heroHeading: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg, flexShrink: 1, minWidth: 0 },
  hero: { ...surfaces.hero },
  eyebrow: { ...typography.eyebrow, color: colors.primary },
  title: { ...typography.title, color: colors.onDark },
  subtitle: { ...typography.body, color: colors.onDarkMuted },
  hint: { color: colors.muted, fontSize: 12, lineHeight: 19 },
  body: { color: colors.muted, fontSize: 14, lineHeight: 22 },
  grid: { gap: 20, alignItems: 'stretch' },
  gridWide: { flexDirection: 'row', alignItems: 'flex-start' },
  column: { flex: 1 },
  card: { ...surfaces.card },
  sectionTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  headingCopy: { flex: 1, minWidth: 0, gap: 5 },
  cardTitle: { color: colors.text, fontSize: 20, lineHeight: 27, fontWeight: '700' },
  badge: { color: colors.primary, backgroundColor: colors.surfaceMuted, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 8, fontSize: 10, fontWeight: '700' },
  metricRow: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  metric: { color: colors.navySurface, fontSize: 44, lineHeight: 52, fontWeight: '700', fontVariant: ['tabular-nums'] },
  metricLabel: { color: colors.text, fontSize: 15, fontWeight: '600' },
  note: { padding: 14, borderRadius: 12, backgroundColor: colors.background, gap: 10 },
  noteTitle: { color: colors.text, fontSize: 14, lineHeight: 21, fontWeight: '600' },
  selectorLabel: { color: colors.text, fontSize: 13, fontWeight: '600' },
  exerciseOptions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { maxWidth: '100%', minHeight: 44, paddingHorizontal: 14, paddingVertical: 12, borderWidth: 1, borderColor: colors.border, borderRadius: 12, justifyContent: 'center' },
  chipSelected: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { color: colors.primary, fontSize: 12, fontWeight: '700', flexShrink: 1 },
  chipTextSelected: { color: colors.primaryText },
  pressed: { opacity: 0.65 },
  strengthMetrics: { flexDirection: 'row', flexWrap: 'wrap', gap: 16 },
  weight: { color: colors.navySurface, fontSize: 24, lineHeight: 32, fontWeight: '700' },
  empty: { paddingVertical: 18, gap: 12 },
  feedback: { padding: 40, gap: 16, alignItems: 'center', backgroundColor: colors.surface, borderRadius: 20 },
  footer: { borderTopWidth: 1, borderColor: colors.border, paddingTop: 20, gap: 16 },
  error: { color: colors.error, fontSize: 14, lineHeight: 22 },
});
