import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Button from './Button';
import IconBadge from './IconBadge';
import { colors, radii, spacing, typography } from '../constants/theme';
import type { useWorkouts } from '../hooks/useWorkouts';

type Props = {
  api: ReturnType<typeof useWorkouts>; disabled: boolean; refreshDisabled: boolean; confirmation: string | null;
  onStart: (id: string) => void; onDelete: (id: string) => void;
  onConfirm: () => void; onKeep: () => void; onClose: () => void;
};

// This panel lives inside Workouts; it does not add a route or a navigation tab.
export default function WorkoutTemplates({ api, disabled, refreshDisabled, confirmation, onStart, onDelete, onConfirm, onKeep, onClose }: Props) {
  const { width, fontScale } = useWindowDimensions();
  const compact = width < 720 || fontScale >= 1.4;

  return (
    <View style={styles.panel}>
      <View style={[styles.heading, compact && styles.headingCompact]}>
        <View style={styles.headingCopy}><IconBadge name="layers-outline" /><Text accessibilityRole="header" style={styles.title}>Saved templates</Text></View>
        <View style={[styles.actions, compact && styles.actionsCompact]}>
          <Button title="Refresh templates" icon="refresh-outline" variant="quiet" onPress={() => api.browseTemplates()} disabled={refreshDisabled} />
          <Button title="Close templates" icon="close-outline" variant="quiet" onPress={onClose} disabled={refreshDisabled} />
        </View>
      </View>
      <Text style={styles.body}>Your private routines, ready to reuse.</Text>
      {api.templatesLoading ? <Text style={styles.body}>Loading saved templates...</Text> : null}
      {api.templatesLoaded && !api.templatesLoading && !api.templates.length ?
        <Text style={styles.body}>No saved templates yet. Open a workout and choose Save as template.</Text> : null}
      <View style={styles.list}>{api.templates.map(item => (
        <View key={item.id} style={styles.card}>
          <Text style={styles.name}>{item.name}</Text>
          <Text style={styles.body}>Saved {new Date(item.created_at).toLocaleString()}</Text>
          <Button title="View template" accessibilityLabel={`View template (${item.name})`} variant="secondary"
            onPress={() => api.browseTemplates(false, item.id)} disabled={disabled} />
          {api.template?.id === item.id ? api.template.exercises.map(exercise => (
            <View key={exercise.exercise_order} style={styles.exercise}>
              <Text style={styles.name}>{`${exercise.exercise_order}. ${exercise.exercise_name}`}</Text>
              {exercise.target_sets.length ? exercise.target_sets.map(set => (
                <Text key={set.set_number} style={styles.body}>{`Target set ${set.set_number}: ${set.reps} reps at ${set.weight} kg`}</Text>
              )) : <Text style={styles.body}>Add your own sets during the workout.</Text>}
            </View>
          )) : null}
          <Button title="Start workout" icon="play-outline" accessibilityLabel={`Start workout (${item.name})`} onPress={() => onStart(item.id)} disabled={disabled} />
          {confirmation === item.id ? (
            <View style={styles.confirmation}>
              <Text style={styles.name}>Delete “{item.name}”?</Text>
              <Text style={styles.body}>Past workouts and sessions started from this template will be kept.</Text>
              <Button title="Keep template" variant="secondary" onPress={onKeep} disabled={refreshDisabled} />
              <Button title="Confirm delete template" onPress={onConfirm} disabled={disabled} />
            </View>
          ) : <Button title="Delete template" accessibilityLabel={`Delete template (${item.name})`} variant="quiet"
            onPress={() => onDelete(item.id)} disabled={disabled} />}
        </View>
      ))}</View>
      {api.hasMoreTemplates ? <Button title="Load more templates" variant="secondary"
        onPress={() => api.browseTemplates(true)} disabled={disabled} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { gap: spacing.lg, minWidth: 0, maxWidth: '100%' },
  heading: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: spacing.md },
  headingCompact: { flexDirection: 'column', alignItems: 'stretch' },
  headingCopy: { flexDirection: 'row', flexShrink: 0, minWidth: 0, maxWidth: '100%', alignItems: 'center', gap: spacing.md },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, minWidth: 0, maxWidth: '100%' },
  actionsCompact: { flexDirection: 'column', alignItems: 'stretch', width: '100%' },
  list: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.lg },
  title: { ...typography.section, color: colors.text, flexShrink: 1 },
  name: { color: colors.text, fontSize: 16, fontWeight: '600' },
  body: { color: colors.muted, fontSize: 14, lineHeight: 21 },
  card: { flexGrow: 1, flexShrink: 1, flexBasis: 280, minWidth: 0, gap: spacing.md, padding: spacing.lg, backgroundColor: colors.inputSurface, borderColor: colors.border, borderWidth: 1, borderRadius: radii.control },
  exercise: { gap: 6, paddingVertical: 8 },
  confirmation: { gap: 10, padding: 12, backgroundColor: colors.surfaceMuted, borderRadius: 8 },
});
