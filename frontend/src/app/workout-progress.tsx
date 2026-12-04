import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useRouter } from 'expo-router';
import Button from '../components/Button';
import SessionStatus from '../components/SessionStatus';
import { StrengthChart, WeeklyActivityChart } from '../components/WorkoutProgressCharts';
import { colors } from '../constants/theme';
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
  const chartWidth = wide ? (Math.min(width, 1200) - 68) / 2 - 42 : Math.min(width, 1200) - 66;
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
    <View style={styles.navigation}>
      <Button title="Back to Dashboard" variant="secondary" onPress={() => router.navigate('/dashboard')} disabled={loggingOut} />
      <Button title={progress.loading ? 'Refreshing...' : 'Refresh progress'} variant="secondary"
        onPress={progress.reload} disabled={progress.loading || loggingOut} />
    </View>
    <View style={styles.hero}>
      <Text style={styles.eyebrow}>YOUR TRAINING, OVER TIME</Text>
      <Text accessibilityRole="header" style={styles.title}>Workout Progress</Text>
      <Text style={styles.subtitle}>See your consistency and the weights you actually lifted.</Text>
      <Text style={styles.hint}>Completed workouts only. Progress includes your full completed history.</Text>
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
        <WeeklyActivityChart weeks={progress.weeks} width={chartWidth} fontScale={fontScale} />
        <View style={styles.note}>
          <Text style={styles.noteTitle}>{thisWeek.count} completed this week</Text>
          <Text style={styles.hint}>Weeks run Monday to Sunday in your local time. The dark green bar is the current week.</Text>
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
              <Text style={[styles.chipText, exercise?.name === item.name && styles.chipTextSelected]}>{item.name}</Text>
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
            <StrengthChart points={points} selectedId={selected?.workout_id} width={chartWidth} fontScale={fontScale}
              disabled={loggingOut} onSelect={point => setSelection({
                owner: progress.owner, name: exercise.name, workoutId: point.workout_id,
              })} />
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
      <Button title={loggingOut ? 'Logging out...' : 'Log out'} variant="secondary" onPress={handleLogout} disabled={loggingOut} />
    </View>
    {logoutError ? <Text style={styles.error} accessibilityRole="alert">{logoutError}</Text> : null}
  </ScrollView>;
}

const styles = StyleSheet.create({
  container: { width: '100%', maxWidth: 1200, alignSelf: 'center', padding: 16, paddingBottom: 32, gap: 24 },
  containerWide: { padding: 24, paddingBottom: 40 },
  navigation: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  hero: { padding: 22, borderRadius: 20, backgroundColor: colors.surfaceMuted, gap: 10, borderWidth: 1, borderColor: colors.softBorder },
  eyebrow: { color: colors.primary, fontSize: 11, fontWeight: '800', letterSpacing: 1 },
  title: { color: colors.text, fontSize: 30, lineHeight: 38, fontWeight: '800' },
  subtitle: { color: colors.muted, fontSize: 16, lineHeight: 24 },
  hint: { color: colors.muted, fontSize: 12, lineHeight: 19 },
  body: { color: colors.muted, fontSize: 14, lineHeight: 22 },
  grid: { gap: 20, alignItems: 'stretch' },
  gridWide: { flexDirection: 'row' },
  column: { flex: 1 },
  card: { minWidth: 0, padding: 16, borderRadius: 20, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, gap: 18 },
  sectionTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  headingCopy: { flex: 1, minWidth: 0, gap: 5 },
  cardTitle: { color: colors.text, fontSize: 20, lineHeight: 27, fontWeight: '700' },
  badge: { color: colors.primary, backgroundColor: colors.surfaceMuted, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 8, fontSize: 10, fontWeight: '800' },
  metricRow: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  metric: { color: colors.primary, fontSize: 48, fontWeight: '800', fontVariant: ['tabular-nums'] },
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
  weight: { color: colors.primary, fontSize: 23, lineHeight: 30, fontWeight: '800' },
  empty: { paddingVertical: 18, gap: 12 },
  feedback: { padding: 40, gap: 16, alignItems: 'center', backgroundColor: colors.surface, borderRadius: 20 },
  footer: { borderTopWidth: 1, borderColor: colors.border, paddingTop: 20, gap: 16 },
  error: { color: colors.error, fontSize: 14, lineHeight: 22 },
});
