import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import Button from '../components/Button';
import TextField from '../components/TextField';
import SessionStatus from '../components/SessionStatus';
import WorkoutTemplates from '../components/WorkoutTemplates';
import { colors } from '../constants/theme';
import { useAuthenticatedSession } from '../hooks/useAuthenticatedSession';
import { useWorkouts } from '../hooks/useWorkouts';
import { isPositiveInteger, MAX_WORKOUT_INTEGER, nextSetValues, WorkoutExercise, WorkoutSet } from '../lib/workouts';

type Edit = { kind: 'exercise'; exerciseId: string; name: string; error: string } |
  { kind: 'set'; exerciseId: string; setId: string; reps: string; weight: string;
    originalReps: number; originalWeight: number; error: string };
type Draft = { owner: string; exercise: string; sets: Record<string, { reps: string; weight: string }>; error: string; edit: Edit | null;
  showTemplates: boolean; templateName: string; templateError: string; deleteTemplateId: string | null;
  confirmRemoval: boolean };
const EMPTY_DRAFT: Draft = { owner: '', exercise: '', sets: {}, error: '', edit: null,
  showTemplates: false, templateName: '', templateError: '', deleteTemplateId: null, confirmRemoval: false };
const formatDate = (value: string) => new Date(value).toLocaleString();

export default function WorkoutsScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ workoutId?: string | string[] }>();
  const workoutId = Array.isArray(params.workoutId) ? 'invalid' : params.workoutId || undefined;
  const { session, checking, sessionError, retrySession, loggingOut, handleLogout, logoutError } = useAuthenticatedSession();
  const api = useWorkouts(session, retrySession, workoutId);
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const form = draft.owner === api.owner ? draft : EMPTY_DRAFT;
  const disabled = !api.loaded || api.loading || api.saving || api.templatesLoading || api.needsReload || api.templateNeedsReload || loggingOut;
  const workout = api.workout;
  const editing = form.edit !== null && workout !== null;
  const editExercise = workout?.workout_exercises.find(exercise => exercise.id === form.edit?.exerciseId);
  const missingEdit = editing && !api.loading && (!editExercise || (form.edit?.kind === 'set' &&
    !editExercise.workout_sets.some(set => set.id === (form.edit?.kind === 'set' ? form.edit.setId : ''))));

  function update(change: (previous: Draft) => Draft) {
    setDraft(previous => change(previous.owner === api.owner ? previous : { ...EMPTY_DRAFT, owner: api.owner }));
  }
  async function start() {
    const id = await api.mutate({ kind: 'start' });
    if (id) router.replace({ pathname: '/workouts', params: { workoutId: id } });
  }
  async function addExercise() {
    if (disabled || editing) return;
    const exerciseName = form.exercise.trim();
    if (!/^[A-Za-z]+$/.test(exerciseName)) {
      update(previous => ({ ...previous, error: 'Exercise names must contain letters only, without spaces or digits.' }));
      return;
    }
    update(previous => ({ ...previous, error: '' }));
    const exerciseOrder = Math.max(0, ...(workout?.workout_exercises.map(exercise => exercise.exercise_order) ?? [])) + 1;
    if (!isPositiveInteger(exerciseOrder)) {
      update(previous => ({ ...previous, error: 'No more exercise positions are available in this workout.' })); return;
    }
    await api.mutate({ kind: 'exercise', exerciseName, exerciseOrder }, () => {
      setDraft(previous => previous.owner === api.owner ? { ...previous, exercise: '', error: '' } : previous);
    });
  }
  async function addSet(exerciseId: string) {
    if (disabled || editing) return;
    const exercise = workout?.workout_exercises.find(value => value.id === exerciseId);
    if (!exercise) return;
    const values = form.sets[exerciseId] ?? nextSetValues(exercise);
    const reps = Number(values.reps), weight = Number(values.weight);
    if (!values.reps.trim() || !isPositiveInteger(reps)) {
      update(previous => ({ ...previous, error: `Repetitions must be a positive whole number no greater than ${MAX_WORKOUT_INTEGER}.` })); return;
    }
    if (!values.weight.trim() || !Number.isFinite(weight) || weight < 0) {
      update(previous => ({ ...previous, error: 'Weight must be a number greater than or equal to zero.' })); return;
    }
    update(previous => ({ ...previous, error: '' }));
    const setNumber = Math.max(0, ...exercise.workout_sets.map(set => set.set_number)) + 1;
    if (!isPositiveInteger(setNumber)) {
      update(previous => ({ ...previous, error: 'No more set positions are available for this exercise.' })); return;
    }
    await api.mutate({ kind: 'set', exerciseId, setNumber, reps, weight }, () => {
      setDraft(previous => {
        if (previous.owner !== api.owner) return previous;
        const sets = { ...previous.sets };
        delete sets[exerciseId];
        return { ...previous, error: '', sets };
      });
    });
  }
  function changeSet(exerciseId: string, field: 'reps' | 'weight', value: string) {
    const exercise = workout?.workout_exercises.find(item => item.id === exerciseId);
    if (!exercise) return;
    update(previous => ({ ...previous, error: '', sets: { ...previous.sets,
      [exerciseId]: { ...(previous.sets[exerciseId] ?? nextSetValues(exercise)), [field]: value } } }));
  }

  function beginExerciseEdit(exercise: WorkoutExercise) {
    if (disabled || editing) return;
    update(previous => ({ ...previous, error: '', edit: {
      kind: 'exercise', exerciseId: exercise.id, name: exercise.exercise_name, error: '',
    } }));
  }
  function beginSetEdit(exerciseId: string, set: WorkoutSet) {
    if (disabled || editing) return;
    update(previous => ({ ...previous, error: '', edit: {
      kind: 'set', exerciseId, setId: set.id, reps: String(set.reps), weight: String(set.weight),
      originalReps: set.reps, originalWeight: set.weight, error: '',
    } }));
  }
  function changeEditedSet(field: 'reps' | 'weight', value: string) {
    update(previous => previous.edit?.kind === 'set' ? {
      ...previous, edit: { ...previous.edit, [field]: value, error: '' },
    } : previous);
  }
  function cancelEdit() {
    if (api.saving || loggingOut) return;
    update(previous => ({ ...previous, edit: null }));
  }
  async function saveEdit() {
    const edit = form.edit;
    if (disabled || !edit || missingEdit) return;
    const showError = (error: string) => update(previous => previous.edit === edit
      ? { ...previous, edit: { ...edit, error } } : previous);
    // Only close the same form that initiated this save.
    const confirmed = () => setDraft(previous => previous.owner === api.owner && previous.edit === edit
      ? { ...previous, edit: null } : previous);
    if (edit.kind === 'exercise') {
      if (!/^[A-Za-z]+$/.test(edit.name)) {
        showError('Exercise names must contain letters only, without spaces or digits.'); return;
      }
      await api.mutate({ kind: 'editExercise', exerciseId: edit.exerciseId, exerciseName: edit.name }, confirmed);
    } else {
      const reps = Number(edit.reps), weight = Number(edit.weight);
      if (!edit.reps.trim() || !isPositiveInteger(reps)) {
        showError(`Repetitions must be a positive whole number no greater than ${MAX_WORKOUT_INTEGER}.`); return;
      }
      if (!edit.weight.trim() || !Number.isFinite(weight) || weight < 0) {
        showError('Weight must be a number greater than or equal to zero.'); return;
      }
      const changes: { reps?: number; weight?: number } = {};
      if (reps !== edit.originalReps) changes.reps = reps;
      if (weight !== edit.originalWeight) changes.weight = weight;
      if (!Object.keys(changes).length) { confirmed(); return; }
      await api.mutate({ kind: 'editSet', exerciseId: edit.exerciseId, setId: edit.setId, changes }, confirmed);
    }
  }

  async function openTemplates() {
    if (!api.loaded || api.loading || api.saving || api.templatesLoading || editing || loggingOut) return;
    update(previous => ({ ...previous, showTemplates: true, deleteTemplateId: null }));
    await api.browseTemplates();
  }
  async function saveTemplate() {
    if (disabled || editing || !workout?.workout_exercises.length) return;
    const name = form.templateName.trim();
    if (!name || name.length > 100) {
      update(previous => ({ ...previous, templateError: 'Enter a template name of 1-100 characters.' })); return;
    }
    await api.changeTemplate({ kind: 'save', name }, () => {
      setDraft(previous => previous.owner === api.owner ? { ...previous, templateName: '', templateError: '' } : previous);
    });
  }
  async function startTemplate(templateId: string) {
    if (disabled || editing) return;
    const id = await api.changeTemplate({ kind: 'start', templateId });
    if (id) router.replace({ pathname: '/workouts', params: { workoutId: id } });
  }
  async function deleteTemplate() {
    if (disabled || editing || !form.deleteTemplateId) return;
    await api.changeTemplate({ kind: 'delete', templateId: form.deleteTemplateId }, () => {
      setDraft(previous => previous.owner === api.owner ? { ...previous, deleteTemplateId: null } : previous);
    });
  }
  async function removeWorkout() {
    if (disabled || editing || !form.confirmRemoval || !workout) return;
    await api.mutate({ kind: 'delete' }, () => router.replace('/workouts'));
  }

  if (checking || !session) return <SessionStatus error={sessionError} onRetry={retrySession} />;

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : Platform.OS === 'android' ? 'height' : undefined} keyboardVerticalOffset={88}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.container}>
      <Text style={styles.title}>{workoutId ? 'Your workout' : 'Recent workouts'}</Text>
      <Button title="Back to Dashboard" variant="secondary" onPress={() => router.dismissTo('/dashboard')} disabled={api.saving || loggingOut || editing} />
      {workoutId ? <Button title="Workout history" variant="secondary" onPress={() => router.replace('/workouts')} disabled={api.saving || loggingOut || editing} /> : null}
      {api.loading ? <Text style={styles.subtitle}>Loading workouts...</Text> : null}
      {api.saving ? <Text style={styles.subtitle}>Saving workout...</Text> : null}
      {api.error ? <Text style={styles.error} accessibilityRole="alert">{api.error}</Text> : null}
      {api.message ? <Text style={styles.success} accessibilityLiveRegion="polite">{api.message}</Text> : null}
      {form.error ? <Text style={styles.error} accessibilityRole="alert">{form.error}</Text> : null}
      <Button title={workoutId ? 'Reload workout' : 'Refresh history'} variant="secondary" onPress={api.reload} disabled={api.loading || api.saving || loggingOut} />
      <Button title="Saved templates" variant="secondary" onPress={openTemplates}
        disabled={!api.loaded || api.loading || api.saving || api.templatesLoading || editing || loggingOut} />
      {form.showTemplates ? <WorkoutTemplates api={api} disabled={disabled || editing}
        refreshDisabled={api.loading || api.saving || api.templatesLoading || editing || loggingOut}
        confirmation={form.deleteTemplateId} onStart={startTemplate}
        onDelete={id => update(previous => ({ ...previous, deleteTemplateId: id }))}
        onConfirm={deleteTemplate} onKeep={() => update(previous => ({ ...previous, deleteTemplateId: null }))}
        onClose={() => update(previous => ({ ...previous, showTemplates: false, deleteTemplateId: null }))} /> : null}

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
          {missingEdit ? <View style={styles.editor}>
            <Text style={styles.error} accessibilityRole="alert">This entry is no longer available. Cancel this edit to continue.</Text>
            <Button title="Cancel edit" variant="secondary" onPress={cancelEdit} disabled={api.saving || loggingOut} />
          </View> : null}
          {workout.workout_exercises.length === 0 ? <Text style={styles.subtitle}>No exercises recorded yet.</Text> : null}
          {workout.workout_exercises.map(exercise => {
            const values = form.sets[exercise.id] ?? nextSetValues(exercise);
            return (
              <View key={exercise.id} style={styles.card}>
                <Text style={styles.cardTitle}>{`${exercise.exercise_order}. ${exercise.exercise_name}`}</Text>
                {exercise.target_sets.length ? <View style={styles.editor}>
                  <Text style={styles.cardTitle}>Template targets</Text>
                  {exercise.target_sets.map(set => <Text key={set.set_number} style={styles.hint}>
                    {`Target set ${set.set_number}: ${set.reps} reps at ${set.weight} kg`}
                  </Text>)}
                  <Text style={styles.hint}>Targets are suggestions. Save each set when you perform it.</Text>
                </View> : null}
                {form.edit?.kind === 'exercise' && form.edit.exerciseId === exercise.id ? (
                  <View style={styles.editor}>
                    <TextField label="New exercise name" value={form.edit.name} autoCapitalize="characters" autoCorrect={false}
                      editable={!disabled} onChangeText={name => update(previous => previous.edit?.kind === 'exercise'
                        ? { ...previous, edit: { ...previous.edit, name, error: '' } } : previous)} />
                    {form.edit.error ? <Text style={styles.error} accessibilityRole="alert">{form.edit.error}</Text> : null}
                    <Button title="Save exercise name" onPress={saveEdit} disabled={disabled} />
                    <Button title="Cancel edit" variant="secondary" onPress={cancelEdit} disabled={api.saving || loggingOut} />
                  </View>
                ) : <Button title={`Edit exercise (${exercise.exercise_order}. ${exercise.exercise_name})`} variant="secondary"
                  onPress={() => beginExerciseEdit(exercise)} disabled={disabled || editing} />}
                {exercise.workout_sets.length === 0 ? <Text style={styles.subtitle}>No sets recorded yet.</Text> : null}
                {exercise.workout_sets.map(set => (
                  <View key={set.id} style={styles.set}>
                    <Text style={styles.subtitle}>{`Set ${set.set_number}: ${set.reps} reps at ${set.weight} kg`}</Text>
                    {form.edit?.kind === 'set' && form.edit.setId === set.id && form.edit.exerciseId === exercise.id ? (
                      <View style={styles.editor}>
                        <TextField label="Edit reps" value={form.edit.reps} keyboardType="number-pad"
                          editable={!disabled} onChangeText={value => changeEditedSet('reps', value)} />
                        <TextField label="Edit weight in kg" value={form.edit.weight} keyboardType="decimal-pad"
                          editable={!disabled} onChangeText={value => changeEditedSet('weight', value)} />
                        {form.edit.error ? <Text style={styles.error} accessibilityRole="alert">{form.edit.error}</Text> : null}
                        <Button title="Save set changes" onPress={saveEdit} disabled={disabled} />
                        <Button title="Cancel edit" variant="secondary" onPress={cancelEdit} disabled={api.saving || loggingOut} />
                      </View>
                    ) : <Button title={`Edit set ${set.set_number} (${exercise.exercise_order}. ${exercise.exercise_name})`}
                      variant="secondary" onPress={() => beginSetEdit(exercise.id, set)} disabled={disabled || editing} />}
                  </View>
                ))}
                {!workout.completed_at ? (
                  <>
                    <TextField label={`Reps (${exercise.exercise_order}. ${exercise.exercise_name})`}
                      value={values.reps} onChangeText={value => changeSet(exercise.id, 'reps', value)}
                      keyboardType="number-pad" editable={!disabled && !editing} />
                    <TextField label={`Weight in kg (${exercise.exercise_order}. ${exercise.exercise_name})`}
                      value={values.weight} onChangeText={value => changeSet(exercise.id, 'weight', value)}
                      keyboardType="decimal-pad" editable={!disabled && !editing} />
                    <Text style={styles.hint}>Enter 0 kg for an unweighted set.</Text>
                    <Button title={`Save set (${exercise.exercise_order}. ${exercise.exercise_name})`} onPress={() => addSet(exercise.id)} disabled={disabled || editing} />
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
                autoCapitalize="none" editable={!disabled && !editing} />
              <Button title="Add exercise" onPress={addExercise} disabled={disabled || editing} />
              <Button title="Complete workout" variant="secondary" onPress={() => api.mutate({ kind: 'complete' })} disabled={disabled || editing} />
            </View>
          ) : <Text style={styles.subtitle}>You can still edit this completed workout. Its completion time stays unchanged.</Text>}
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Save as template</Text>
            <Text style={styles.hint}>Reuse this workout's exercises and target sets next time.</Text>
            <TextField label="Template name" value={form.templateName} error={form.templateError} maxLength={100}
              editable={!disabled && !editing} onChangeText={templateName => update(previous => ({ ...previous, templateName, templateError: '' }))} />
            <Button title="Save template" onPress={saveTemplate} disabled={disabled || editing || !workout.workout_exercises.length} />
            {!workout.workout_exercises.length ? <Text style={styles.hint}>Add an exercise before saving a template.</Text> : null}
          </View>
          <View style={styles.card}>
            {form.confirmRemoval ? <>
              <Text style={styles.cardTitle}>{workout.completed_at ? 'Delete this completed workout?' : 'Cancel this workout?'}</Text>
              <Text style={styles.hint}>This permanently removes the workout and all its exercises and sets. It cannot be undone. Saved templates are kept.</Text>
              {workout.completed_at ? <Text style={styles.hint}>It will no longer count in your workout history or progress graphs after refreshing them.</Text> : null}
              <Button title="Keep workout" variant="secondary" disabled={api.saving || loggingOut}
                onPress={() => update(previous => ({ ...previous, confirmRemoval: false }))} />
              <Button title={workout.completed_at ? 'Confirm delete workout' : 'Confirm cancel workout'}
                onPress={removeWorkout} disabled={disabled || editing} />
            </> : <Button title={workout.completed_at ? 'Delete workout' : 'Cancel workout'} variant="secondary"
              onPress={() => update(previous => ({ ...previous, confirmRemoval: true }))} disabled={disabled || editing} />}
          </View>
        </>
      ) : null}

      <View style={styles.divider} />
      <Button title={loggingOut ? 'Logging out...' : 'Log out'} variant="secondary" onPress={handleLogout} disabled={loggingOut} />
      {logoutError ? <Text style={styles.error} accessibilityRole="alert">{logoutError}</Text> : null}
    </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  container: { padding: 24, gap: 16, width: '100%', maxWidth: 600, alignSelf: 'center' },
  title: { fontSize: 26, fontWeight: '700', color: colors.text },
  subtitle: { fontSize: 15, lineHeight: 21, color: colors.muted },
  card: { padding: 16, gap: 12, borderWidth: 1, borderColor: colors.border, borderRadius: 10, backgroundColor: colors.surface },
  cardTitle: { fontSize: 17, fontWeight: '600', color: colors.text },
  hint: { fontSize: 13, lineHeight: 19, color: colors.muted },
  set: { gap: 8, paddingTop: 8, borderTopWidth: 1, borderColor: colors.border },
  editor: { gap: 10, padding: 12, borderRadius: 8, backgroundColor: colors.background },
  divider: { height: 1, backgroundColor: colors.border },
  error: { fontSize: 15, color: colors.error },
  success: { fontSize: 15, color: colors.success },
});
