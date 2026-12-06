import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import Button from './Button';
import { StrengthChart } from './WorkoutProgressCharts';
import { colors, surfaces } from '../constants/theme';
import { completionDate, weightLabel } from '../lib/workoutProgress';
import type { useWorkoutProgress } from '../hooks/useWorkoutProgress';

export type StrengthSelection = { owner: string; name: string; workoutId: string };
type Props = {
  progress: ReturnType<typeof useWorkoutProgress>;
  width: number;
  fontScale: number;
  disabled: boolean;
  selection: StrengthSelection;
  onSelect: (selection: StrengthSelection) => void;
  onViewWorkout: (id: string) => void;
};

export default function WorkoutStrengthPanel({ progress, width, fontScale, disabled, selection, onSelect, onViewWorkout }: Props) {
  const stackedSelection = width < 520 || fontScale >= 1.4;
  const exercises = progress.data?.exercises ?? [];
  const exercise = exercises.find(item => selection.owner === progress.owner && item.name === selection.name) ?? exercises[0];
  const points = exercise?.points ?? [];
  const latest = points[points.length - 1];
  const selected = points.find(point => selection.owner === progress.owner && selection.name === exercise?.name &&
    point.workout_id === selection.workoutId) ?? latest;
  const best = points.length ? Math.max(...points.map(point => point.max_weight)) : null;

  return <View style={styles.card} testID="workouts-strength-panel">
    <View style={styles.heading}>
      <View style={styles.copy}>
        <Text style={styles.eyebrow}>SEE HOW FAR YOU'VE COME</Text>
        <Text accessibilityRole="header" style={styles.title}>Strength progression</Text>
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel="Refresh progress" onPress={progress.reload}
        disabled={progress.loading || disabled} accessibilityState={{ disabled: progress.loading || disabled }}
        style={({ pressed }) => [styles.refresh, pressed && styles.pressed]}>
        <Text style={styles.refreshText}>Refresh</Text>
      </Pressable>
    </View>
    <Text style={styles.body}>Your heaviest performed set in each completed session.</Text>

    {progress.loading ? <View style={styles.empty} accessibilityLiveRegion="polite">
      <ActivityIndicator color={colors.primary} accessibilityLabel="Loading strength progress" />
      <Text style={styles.body}>Loading your strength history...</Text>
    </View> : progress.error ? <View style={styles.empty}>
      <Text style={styles.error} accessibilityRole="alert">{progress.error}</Text>
      <Button title="Retry loading progress" onPress={progress.reload} disabled={disabled} />
    </View> : exercises.length ? <>
      <Text style={styles.label}>Exercise</Text>
      <View style={styles.options}>
        {exercises.map(item => <Pressable key={item.name} accessibilityRole="button"
          accessibilityLabel={'Select exercise ' + item.name}
          accessibilityState={{ selected: exercise?.name === item.name, disabled }} disabled={disabled}
          onPress={() => onSelect({ owner: progress.owner, name: item.name, workoutId: '' })}
          style={({ pressed }) => [styles.chip, exercise?.name === item.name && styles.selectedChip, pressed && styles.pressed]}>
          <Text style={[styles.chipText, exercise?.name === item.name && styles.selectedChipText]}>{item.name}</Text>
        </Pressable>)}
      </View>
      {latest ? <>
        <View style={styles.metrics}>
          <View style={styles.metric}>
            <Text style={styles.body}>Latest session</Text><Text style={styles.weight}>{weightLabel(latest.max_weight)}</Text>
          </View>
          <View style={styles.metric}>
            <Text style={styles.body}>Personal best</Text><Text style={styles.weight}>{weightLabel(best!)}</Text>
          </View>
          <View style={styles.metric}>
            <Text style={styles.body}>Sessions</Text><Text style={styles.weight}>{points.length}</Text>
          </View>
        </View>
        <Text style={styles.hint}>WEIGHT (KG) · OLDEST TO NEWEST</Text>
        <StrengthChart points={points} selectedId={selected?.workout_id} width={width} fontScale={fontScale}
          disabled={disabled} onSelect={point => onSelect({ owner: progress.owner, name: exercise.name, workoutId: point.workout_id })} />
        {selected ? <View style={[styles.selectedSession, stackedSelection && styles.selectedSessionCompact]}>
          <View style={stackedSelection ? styles.selectedSessionCopyCompact : styles.copy}>
            <Text style={styles.label}>{completionDate(selected.completed_at)}</Text>
            <Text style={styles.body}>{weightLabel(selected.max_weight)} · heaviest performed set</Text>
          </View>
          <Button title="View selected workout" variant="secondary" disabled={disabled} onPress={() => onViewWorkout(selected.workout_id)} />
        </View> : null}
        <Text style={styles.hint}>Select a point to explore a session. Scroll the graph for longer histories. Template targets are excluded.</Text>
        {points.length === 1 ? <Text style={styles.body}>One session recorded. Complete another session with this exercise to see your trend.</Text> : null}
        {best === 0 ? <Text style={styles.hint}>0 kg means no external weight. Bodyweight is not measured by this graph.</Text> : null}
      </> : <View style={styles.empty}>
        <Text style={styles.emptyTitle}>No performed sets for {exercise.name}</Text>
        <Text style={styles.body}>Log a set and finish the workout to start this exercise's graph.</Text>
      </View>}
    </> : <View style={styles.empty}>
      <View style={styles.emptyMark}><Text style={styles.emptySymbol}>↗</Text></View>
      <Text style={styles.emptyTitle}>Your next set is the beginning.</Text>
      <Text style={styles.emptyBody}>Log an exercise and its sets, then complete your workout. Your strength graph will grow here with every session.</Text>
    </View>}
  </View>;
}

const styles = StyleSheet.create({
  card: { ...surfaces.card, padding: 24, gap: 18, borderRadius: 18, borderWidth: 1, borderColor: colors.border,
    backgroundColor: colors.surface, minWidth: 0 },
  heading: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  copy: { flex: 1, minWidth: 0, gap: 5 },
  eyebrow: { color: colors.primary, fontSize: 10, fontWeight: '700', letterSpacing: 1.2, lineHeight: 17 },
  title: { color: colors.text, fontSize: 23, fontWeight: '700', lineHeight: 31, letterSpacing: -0.4 },
  body: { color: colors.muted, fontSize: 13, lineHeight: 21 },
  hint: { color: colors.muted, fontSize: 11, lineHeight: 18 },
  label: { color: colors.text, fontSize: 13, fontWeight: '600', lineHeight: 20 },
  refresh: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 },
  refreshText: { color: colors.primary, fontSize: 13, fontWeight: '600' },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { maxWidth: '100%', minHeight: 44, paddingVertical: 12, paddingHorizontal: 14, borderRadius: 9,
    borderWidth: 1, borderColor: colors.border, justifyContent: 'center' },
  selectedChip: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { color: colors.primary, fontSize: 11, fontWeight: '700', flexShrink: 1 },
  selectedChipText: { color: colors.primaryText },
  pressed: { opacity: 0.6 },
  metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: 20, paddingVertical: 6 },
  metric: { flexGrow: 1, gap: 5 },
  weight: { color: colors.text, fontSize: 28, fontWeight: '700', lineHeight: 36, fontVariant: ['tabular-nums'] },
  selectedSession: { backgroundColor: colors.surfaceMuted, padding: 14, borderRadius: 12,
    flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 14 },
  selectedSessionCompact: { flexDirection: 'column', flexWrap: 'nowrap', alignItems: 'stretch' },
  selectedSessionCopyCompact: { minWidth: 0, gap: 5, flexShrink: 0 },
  empty: { minHeight: 250, alignItems: 'center', justifyContent: 'center', paddingVertical: 30, gap: 14 },
  emptyMark: { width: 58, height: 58, borderRadius: 18, backgroundColor: colors.surfaceMuted, alignItems: 'center', justifyContent: 'center' },
  emptySymbol: { fontSize: 30, fontWeight: '500', color: colors.primary },
  emptyTitle: { color: colors.text, fontSize: 19, fontWeight: '700', lineHeight: 27, textAlign: 'center' },
  emptyBody: { color: colors.muted, fontSize: 14, lineHeight: 23, maxWidth: 370, textAlign: 'center' },
  error: { color: colors.error, fontSize: 14, lineHeight: 22 },
});
