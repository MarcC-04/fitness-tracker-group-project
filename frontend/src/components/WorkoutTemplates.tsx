import { StyleSheet, Text, View } from 'react-native';
import Button from './Button';
import { colors } from '../constants/theme';
import type { useWorkouts } from '../hooks/useWorkouts';

type Props = {
  api: ReturnType<typeof useWorkouts>; disabled: boolean; refreshDisabled: boolean; confirmation: string | null;
  onStart: (id: string) => void; onDelete: (id: string) => void;
  onConfirm: () => void; onKeep: () => void; onClose: () => void;
};

// This panel lives inside Workouts; it does not add a route or a navigation tab.
export default function WorkoutTemplates({ api, disabled, refreshDisabled, confirmation, onStart, onDelete, onConfirm, onKeep, onClose }: Props) {
  return (
    <View style={styles.panel}>
      <Text style={styles.title}>Saved templates</Text>
      <Text style={styles.body}>Your templates are private to your account and available on mobile and web.</Text>
      <Button title="Close templates" variant="secondary" onPress={onClose} disabled={refreshDisabled} />
      <Button title="Refresh templates" variant="secondary" onPress={() => api.browseTemplates()} disabled={refreshDisabled} />
      {api.templatesLoading ? <Text style={styles.body}>Loading saved templates...</Text> : null}
      {api.templatesLoaded && !api.templatesLoading && !api.templates.length ?
        <Text style={styles.body}>No saved templates yet. Open a workout and choose Save as template.</Text> : null}
      {api.templates.map(item => (
        <View key={item.id} style={styles.card}>
          <Text style={styles.name}>{item.name}</Text>
          <Text style={styles.body}>Saved {new Date(item.created_at).toLocaleString()}</Text>
          <Button title={`View template (${item.name})`} variant="secondary"
            onPress={() => api.browseTemplates(false, item.id)} disabled={disabled} />
          {api.template?.id === item.id ? api.template.exercises.map(exercise => (
            <View key={exercise.exercise_order} style={styles.exercise}>
              <Text style={styles.name}>{`${exercise.exercise_order}. ${exercise.exercise_name}`}</Text>
              {exercise.target_sets.length ? exercise.target_sets.map(set => (
                <Text key={set.set_number} style={styles.body}>{`Target set ${set.set_number}: ${set.reps} reps at ${set.weight} kg`}</Text>
              )) : <Text style={styles.body}>Add your own sets during the workout.</Text>}
            </View>
          )) : null}
          <Button title={`Start workout (${item.name})`} onPress={() => onStart(item.id)} disabled={disabled} />
          {confirmation === item.id ? (
            <View style={styles.confirmation}>
              <Text style={styles.name}>Delete “{item.name}”?</Text>
              <Text style={styles.body}>Past workouts and sessions started from this template will be kept.</Text>
              <Button title="Keep template" variant="secondary" onPress={onKeep} disabled={refreshDisabled} />
              <Button title="Confirm delete template" onPress={onConfirm} disabled={disabled} />
            </View>
          ) : <Button title={`Delete template (${item.name})`} variant="secondary"
            onPress={() => onDelete(item.id)} disabled={disabled} />}
        </View>
      ))}
      {api.hasMoreTemplates ? <Button title="Load more templates" variant="secondary"
        onPress={() => api.browseTemplates(true)} disabled={disabled} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { gap: 12 },
  title: { color: colors.text, fontSize: 21, fontWeight: '700' },
  name: { color: colors.text, fontSize: 16, fontWeight: '600' },
  body: { color: colors.muted, fontSize: 14, lineHeight: 21 },
  card: { gap: 12, padding: 16, backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: 10 },
  exercise: { gap: 6, paddingVertical: 8 },
  confirmation: { gap: 10, padding: 12, backgroundColor: colors.background, borderRadius: 8 },
});
