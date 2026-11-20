import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import Button from '../components/Button';
import TextField from '../components/TextField';
import SessionStatus from '../components/SessionStatus';
import { colors } from '../constants/theme';
import { useAuthenticatedSession } from '../hooks/useAuthenticatedSession';
import { useWorkouts } from '../hooks/useWorkouts';

type Draft = { owner: string; exercise: string; sets: Record<string, { reps: string; weight: string }>; error: string };
const EMPTY_DRAFT: Draft = { owner: '', exercise: '', sets: {}, error: '' };
const formatDate = (value: string) => new Date(value).toLocaleString();

export default function WorkoutsScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ workoutId?: string | string[] }>();
  const workoutId = Array.isArray(params.workoutId) ? 'invalid' : params.workoutId || undefined;
  const { session, checking, sessionError, retrySession, loggingOut, handleLogout, logoutError } = useAuthenticatedSession();
  const api = useWorkouts(session, retrySession, workoutId);
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const form = draft.owner === api.owner ? draft : EMPTY_DRAFT;
  const disabled = !api.loaded || api.loading || api.saving || api.needsReload || loggingOut;
  const workout = api.workout;

  function update(change: (previous: Draft) => Draft) {
    setDraft(previous => change(previous.owner === api.owner ? previous : { ...EMPTY_DRAFT, owner: api.owner }));
  }
  async function start() {
    const id = await api.mutate({ kind: 'start' });
    if (id) router.replace({ pathname: '/workouts', params: { workoutId: id } });
  }
  async function addExercise() {
    if (disabled) return;
    const exerciseName = form.exercise.trim();
    if (!/^[A-Za-z]+$/.test(exerciseName)) {
      update(previous => ({ ...previous, error: 'Exercise names must contain letters only, without spaces or digits.' }));
      return;
    }
    update(previous => ({ ...previous, error: '' }));
    const exerciseOrder = Math.max(0, ...(workout?.workout_exercises.map(exercise => exercise.exercise_order) ?? [])) + 1;
    await api.mutate({ kind: 'exercise', exerciseName, exerciseOrder }, () => {
      setDraft(previous => previous.owner === api.owner ? { ...previous, exercise: '', error: '' } : previous);
    });
  }
  async function addSet(exerciseId: string) {
    if (disabled) return;
    const values = form.sets[exerciseId] ?? { reps: '', weight: '0' };
    const reps = Number(values.reps), weight = Number(values.weight);
    if (!values.reps.trim() || !Number.isSafeInteger(reps) || reps <= 0) {
      update(previous => ({ ...previous, error: 'Repetitions must be a positive whole number.' })); return;
    }
    if (!values.weight.trim() || !Number.isFinite(weight) || weight < 0) {
      update(previous => ({ ...previous, error: 'Weight must be a number greater than or equal to zero.' })); return;
    }
    update(previous => ({ ...previous, error: '' }));
    const exercise = workout?.workout_exercises.find(value => value.id === exerciseId);
    const setNumber = Math.max(0, ...(exercise?.workout_sets.map(set => set.set_number) ?? [])) + 1;
    await api.mutate({ kind: 'set', exerciseId, setNumber, reps, weight }, () => {
      setDraft(previous => previous.owner === api.owner ? { ...previous, error: '',
        sets: { ...previous.sets, [exerciseId]: { reps: '', weight: values.weight } } } : previous);
    });
  }
  function changeSet(exerciseId: string, field: 'reps' | 'weight', value: string) {
    update(previous => ({ ...previous, error: '', sets: { ...previous.sets,
      [exerciseId]: { ...(previous.sets[exerciseId] ?? { reps: '', weight: '0' }), [field]: value } } }));
  }

  if (checking || !session) return <SessionStatus error={sessionError} onRetry={retrySession} />;

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>{workoutId ? 'Your workout' : 'Recent workouts'}</Text>
      <Button title="Back to Dashboard" variant="secondary" onPress={() => router.dismissTo('/dashboard')} disabled={api.saving || loggingOut} />
      {workoutId ? <Button title="Workout history" variant="secondary" onPress={() => router.replace('/workouts')} disabled={api.saving || loggingOut} /> : null}
      {api.loading ? <Text style={styles.subtitle}>Loading workouts...</Text> : null}
      {api.saving ? <Text style={styles.subtitle}>Saving workout...</Text> : null}
      {api.error ? <Text style={styles.error} accessibilityRole="alert">{api.error}</Text> : null}
      {api.message ? <Text style={styles.success} accessibilityLiveRegion="polite">{api.message}</Text> : null}
      {form.error ? <Text style={styles.error} accessibilityRole="alert">{form.error}</Text> : null}
      <Button title={workoutId ? 'Reload workout' : 'Refresh history'} variant="secondary" onPress={api.reload} disabled={api.loading || api.saving || loggingOut} />

      {!workoutId ? (
        <>
          <Text style={styles.subtitle}>Showing up to 50 recent sessions. Older sessions may not appear here.</Text>
          <Button title="Start workout" onPress={start} disabled={disabled} />
          {api.loaded && api.workouts.length === 0 ? <Text style={styles.subtitle}>No workouts yet. Start your first session when you are ready.</Text> : null}
          {api.workouts.map(item => (
            <View key={item.id} style={styles.card}>
              <Text style={styles.cardTitle}>{formatDate(item.started_at)}</Text>
              <Text style={styles.subtitle}>{item.completed_at ? 'Completed' : 'Ongoing'}</Text>
              <Button title={item.completed_at ? 'View details' : 'Resume workout'} variant="secondary"
                onPress={() => router.replace({ pathname: '/workouts', params: { workoutId: item.id } })}
                disabled={api.saving || loggingOut} />
            </View>
          ))}
        </>
      ) : workout ? (
        <>
          <Text style={styles.subtitle}>Started: {formatDate(workout.started_at)}</Text>
          <Text style={styles.cardTitle}>{workout.completed_at ? `Completed: ${formatDate(workout.completed_at)}` : 'Ongoing workout'}</Text>
          {workout.workout_exercises.length === 0 ? <Text style={styles.subtitle}>No exercises recorded yet.</Text> : null}
          {workout.workout_exercises.map(exercise => {
            const values = form.sets[exercise.id] ?? { reps: '', weight: '0' };
            return (
              <View key={exercise.id} style={styles.card}>
                <Text style={styles.cardTitle}>{`${exercise.exercise_order}. ${exercise.exercise_name}`}</Text>
                {exercise.workout_sets.length === 0 ? <Text style={styles.subtitle}>No sets recorded yet.</Text> : null}
                {exercise.workout_sets.map(set => (
                  <Text key={set.id} style={styles.subtitle}>{`Set ${set.set_number}: ${set.reps} reps at ${set.weight} kg`}</Text>
                ))}
                {!workout.completed_at ? (
                  <>
                    <TextField label={`Reps (${exercise.exercise_order}. ${exercise.exercise_name})`}
                      value={values.reps} onChangeText={value => changeSet(exercise.id, 'reps', value)}
                      keyboardType="number-pad" editable={!disabled} />
                    <TextField label={`Weight in kg (${exercise.exercise_order}. ${exercise.exercise_name})`}
                      value={values.weight} onChangeText={value => changeSet(exercise.id, 'weight', value)}
                      keyboardType="decimal-pad" editable={!disabled} />
                    <Text style={styles.hint}>Enter 0 kg for an unweighted set.</Text>
                    <Button title={`Save set (${exercise.exercise_order}. ${exercise.exercise_name})`} onPress={() => addSet(exercise.id)} disabled={disabled} />
                  </>
                ) : null}
              </View>
            );
          })}
          {!workout.completed_at ? (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Add an exercise</Text>
              <Text style={styles.hint}>Letters only, with no spaces or digits. For example: BenchPress.</Text>
              <TextField label="Exercise name" value={form.exercise}
                onChangeText={value => update(previous => ({ ...previous, exercise: value, error: '' }))}
                autoCapitalize="none" editable={!disabled} />
              <Button title="Add exercise" onPress={addExercise} disabled={disabled} />
              <Button title="Complete workout" variant="secondary" onPress={() => api.mutate({ kind: 'complete' })} disabled={disabled} />
            </View>
          ) : <Text style={styles.subtitle}>This completed workout is read-only.</Text>}
        </>
      ) : null}

      <View style={styles.divider} />
      <Button title={loggingOut ? 'Logging out...' : 'Log out'} variant="secondary" onPress={handleLogout} disabled={loggingOut} />
      {logoutError ? <Text style={styles.error} accessibilityRole="alert">{logoutError}</Text> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 16, width: '100%', maxWidth: 600, alignSelf: 'center' },
  title: { fontSize: 26, fontWeight: '700', color: colors.text },
  subtitle: { fontSize: 15, lineHeight: 21, color: colors.muted },
  card: { padding: 16, gap: 12, borderWidth: 1, borderColor: colors.border, borderRadius: 10, backgroundColor: colors.surface },
  cardTitle: { fontSize: 17, fontWeight: '600', color: colors.text },
  hint: { fontSize: 13, lineHeight: 19, color: colors.muted },
  divider: { height: 1, backgroundColor: colors.border },
  error: { fontSize: 15, color: colors.error },
  success: { fontSize: 15, color: colors.success },
});
