import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import Button from '../components/Button';
import TextField from '../components/TextField';
import SessionStatus from '../components/SessionStatus';
import WorkoutTemplates from '../components/WorkoutTemplates';
import WorkoutStrengthPanel, { type StrengthSelection } from '../components/WorkoutStrengthPanel';
import { WeeklyActivityChart } from '../components/WorkoutProgressCharts';
import { useWorkoutProgress } from '../hooks/useWorkoutProgress';
import { colors, radii, surfaces } from '../constants/theme';
import { useAuthenticatedSession } from '../hooks/useAuthenticatedSession';
import { useWorkouts } from '../hooks/useWorkouts';
import { isPositiveInteger, MAX_WORKOUT_INTEGER, nextSetValues, workoutTitle, WorkoutExercise, WorkoutSet } from '../lib/workouts';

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
  const progress = useWorkoutProgress(workoutId ? null : session, retrySession);
  const [selection, setSelection] = useState<StrengthSelection>({ owner: '', name: '', workoutId: '' });
  const [historyFilter, setHistoryFilter] = useState<'all' | 'active' | 'completed'>('all');
  const { width, fontScale } = useWindowDimensions();
  const compact = width < 720 || fontScale >= 1.4;
  const wide = width >= 1060 && fontScale < 1.4;
  const contentWidth = Math.min(width, 1240) - (compact ? 32 : 64);
  const strengthWidth = Math.max(180, (wide ? (contentWidth - 24) * 2 / 3 : contentWidth) - 50);
  const activityWidth = Math.max(180, (wide ? (contentWidth - 24) / 3 : contentWidth) - 50);
  const orderedWorkouts = [...api.workouts.filter(item => !item.completed_at), ...api.workouts.filter(item => item.completed_at)];
  const visibleWorkouts = orderedWorkouts.filter(item => historyFilter === 'all' ||
    (historyFilter === 'completed' ? !!item.completed_at : !item.completed_at));
  const activeCount = api.workouts.filter(item => !item.completed_at).length;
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
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.container, compact && styles.containerCompact]}>
      <View style={styles.breadcrumbs}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back to Dashboard"
          onPress={() => router.navigate('/dashboard')} disabled={api.saving || loggingOut || editing} style={styles.breadcrumb}>
          <Text style={styles.breadcrumbText}>Home</Text>
        </Pressable>
        <Text style={styles.hint}>/</Text>
        {workoutId ? <Pressable accessibilityRole="button" accessibilityLabel="Workout history"
          onPress={() => router.replace('/workouts')} disabled={api.saving || loggingOut || editing} style={styles.breadcrumb}>
          <Text style={styles.breadcrumbText}>Workouts</Text>
        </Pressable> : <Text style={styles.hint}>Workouts</Text>}
        {workoutId ? <Text style={styles.hint}>/ Session</Text> : null}
      </View>

      <View style={styles.pageHeading}>
        <View style={styles.headingCopy}>
          <Text style={styles.heroEyebrow}>MAKE EVERY SESSION COUNT</Text>
          <Text accessibilityRole="header" style={styles.title}>{workoutId ? workout?.template_name || 'Your workout' : 'Workouts'}</Text>
          <Text style={styles.intro}>{workoutId ? 'A clear place for every exercise, rep and set.' : 'Build your routine. Track your strength. Keep moving forward.'}</Text>
        </View>
        <View style={styles.actions}>
          <Button title="Saved templates" icon="layers-outline" tone="inverse" variant="secondary" onPress={openTemplates}
            disabled={!api.loaded || api.loading || api.saving || api.templatesLoading || editing || loggingOut} />
          {!workoutId ? <Button title="Start workout" icon="play" tone="inverse" onPress={start} disabled={disabled} /> :
            <Button title="Reload workout" icon="refresh-outline" tone="inverse" variant="secondary" onPress={api.reload} disabled={api.loading || api.saving || loggingOut} />}
        </View>
      </View>
      {api.loading ? <Text style={styles.subtitle} accessibilityLiveRegion="polite">Loading workouts...</Text> : null}
      {api.saving ? <Text style={styles.subtitle} accessibilityLiveRegion="polite">Saving workout...</Text> : null}
      {api.error ? <Text style={styles.error} accessibilityRole="alert">{api.error}</Text> : null}
      {api.message ? <Text style={styles.success} accessibilityLiveRegion="polite">{api.message}</Text> : null}
      {form.error ? <Text style={styles.error} accessibilityRole="alert">{form.error}</Text> : null}
      {form.showTemplates ? <View style={styles.card}><WorkoutTemplates api={api} disabled={disabled || editing}
        refreshDisabled={api.loading || api.saving || api.templatesLoading || editing || loggingOut}
        confirmation={form.deleteTemplateId} onStart={startTemplate}
        onDelete={id => update(previous => ({ ...previous, deleteTemplateId: id }))}
        onConfirm={deleteTemplate} onKeep={() => update(previous => ({ ...previous, deleteTemplateId: null }))}
        onClose={() => update(previous => ({ ...previous, showTemplates: false, deleteTemplateId: null }))} /></View> : null}

      {!workoutId ? <>
        <View style={styles.stats}>
          <View style={styles.stat}><Text style={styles.statLabel}>COMPLETED THIS WEEK</Text>
            <Text style={styles.statNumber}>{progress.data ? progress.weeks[7].count : '—'}</Text>
            <Text style={styles.hint}>A fresh start every Monday</Text></View>
          <View style={styles.stat}><Text style={styles.statLabel}>COMPLETED WORKOUTS</Text>
            <Text style={styles.statNumber}>{progress.data ? progress.data.completed_workouts.length : '—'}</Text>
            <Text style={styles.hint}>Your full completed history</Text></View>
          <View style={styles.stat}><Text style={styles.statLabel}>RECENT IN PROGRESS</Text>
            <Text style={styles.statNumber}>{api.loaded ? activeCount : '—'}</Text>
            <Text style={styles.hint}>Pick up where you left off</Text></View>
        </View>

        <View style={[styles.columns, wide && styles.columnsWide]} testID={wide ? 'workouts-wide' : 'workouts-stacked'}>
          <View style={[styles.mainColumn, wide && styles.mainColumnWide]}>
            <WorkoutStrengthPanel progress={progress} width={strengthWidth} fontScale={fontScale} disabled={loggingOut}
              selection={selection} onSelect={setSelection}
              onViewWorkout={id => router.replace({ pathname: '/workouts', params: { workoutId: id } })} />
          </View>
          <View style={[styles.sideColumn, wide && styles.sideColumnWide]}>
            <View style={[styles.card, styles.activityCard]}>
              <Text style={styles.eyebrow}>BUILD YOUR CONSISTENCY</Text>
              <Text accessibilityRole="header" style={styles.cardTitle}>Your weekly rhythm</Text>
              <Text style={styles.subtitle}>Completed workouts over the last eight weeks.</Text>
              {progress.data ? <>
                <WeeklyActivityChart weeks={progress.weeks} width={activityWidth} fontScale={fontScale} />
                <View style={styles.note}><Text style={styles.smallTitle}>{progress.weeks[7].count} completed this week</Text>
                  <Text style={styles.hint}>The dark blue bar is this week. Every completed session counts.</Text></View>
              </> : <View style={styles.activityEmpty}><Text style={styles.subtitle}>{progress.loading ? 'Loading activity...' : 'Your activity will appear when progress is available.'}</Text></View>}
              <Pressable accessibilityRole="button" accessibilityLabel="Workout Progress" disabled={loggingOut}
                onPress={() => router.push('/workout-progress')} style={styles.textAction}>
                <Text style={styles.textActionLabel}>Explore all progress →</Text>
              </Pressable>
            </View>
            <View style={styles.tip}><Text style={styles.smallTitle}>A routine worth repeating</Text>
              <Text style={styles.subtitle}>Open a workout and save it as a template. Next time, your exercises and target sets are ready to go.</Text></View>
          </View>
        </View>

        <View style={styles.historySection}>
          <View style={styles.sectionHeading}>
            <View style={[styles.headingCopy, compact && styles.historyHeadingCopyCompact]}><Text accessibilityRole="header" style={styles.sectionTitle}>Recent workouts</Text>
              <Text style={styles.hint}>Showing up to 50 recent sessions. Older sessions may not appear here.</Text></View>
            <Pressable accessibilityRole="button" accessibilityLabel="Refresh history"
              onPress={() => { api.reload(); progress.reload(); }} disabled={api.loading || api.saving || loggingOut}
              style={styles.textAction}><Text style={styles.textActionLabel}>Refresh history</Text></Pressable>
          </View>
          <View style={styles.filters}>
            {([{ value: 'all', label: 'All sessions' }, { value: 'active', label: 'In progress' },
              { value: 'completed', label: 'Completed' }] as const).map(filter => <Pressable key={filter.value}
              accessibilityRole="button" accessibilityLabel={'Show ' + filter.label.toLowerCase()}
              accessibilityState={{ selected: historyFilter === filter.value }} onPress={() => setHistoryFilter(filter.value)}
              style={[styles.filter, historyFilter === filter.value && styles.filterSelected]}>
              <Text style={[styles.filterLabel, historyFilter === filter.value && styles.filterLabelSelected]}>{filter.label}</Text>
            </Pressable>)}
          </View>
          <View style={styles.historyList}>
            {api.loaded && api.workouts.length === 0 ? <View style={styles.empty}>
              <Text style={styles.cardTitle}>Make room for your first session.</Text>
              <Text style={styles.subtitle}>No workouts yet. Start your first session when you are ready.</Text>
            </View> : null}
            {api.loaded && api.workouts.length > 0 && !visibleWorkouts.length ? <View style={styles.empty}>
              <Text style={styles.subtitle}>No sessions match this filter. Choose another view to see your workouts.</Text>
            </View> : null}
            {visibleWorkouts.map(item => <View key={item.id} testID={'workout-row-' + item.id} style={[styles.historyRow, compact && styles.historyRowCompact]}>
              <View style={styles.historyDate}>
                <View style={[styles.sessionMark, !item.completed_at && styles.activeMark]}><Text style={styles.sessionMarkText}>{item.completed_at ? '✓' : '↗'}</Text></View>
                <View style={styles.headingCopy}><Text style={styles.smallTitle}>{workoutTitle(item)}</Text>
                  <Text style={styles.hint}>{item.completed_at ? 'Session saved to your history' : 'Your session is ready to continue'}</Text></View>
              </View>
              <Text style={[styles.status, !item.completed_at && styles.activeStatus]}>{item.completed_at ? 'Completed' : 'Ongoing'}</Text>
              <Button title={item.completed_at ? 'View details' : 'Resume workout'} accessibilityLabel={item.completed_at ? 'View details' : 'Resume workout'} variant="secondary"
                onPress={() => router.replace({ pathname: '/workouts', params: { workoutId: item.id } })} disabled={api.saving || loggingOut} />
            </View>)}
          </View>
        </View>
      </> : workout ? <>
        <View style={styles.sessionBanner}>
          <View style={styles.headingCopy}><Text style={styles.smallTitle}>Started: {formatDate(workout.started_at)}</Text>
            <Text style={styles.subtitle}>{workout.completed_at ? `Completed: ${formatDate(workout.completed_at)}` : 'Ongoing workout'}</Text></View>
          <Text style={[styles.status, !workout.completed_at && styles.activeStatus]}>{workout.completed_at ? 'Completed' : 'In progress'}</Text>
        </View>
        {missingEdit ? <View style={styles.editor}>
          <Text style={styles.error} accessibilityRole="alert">This entry is no longer available. Cancel this edit to continue.</Text>
          <Button title="Cancel edit" variant="secondary" onPress={cancelEdit} disabled={api.saving || loggingOut} />
        </View> : null}
        <View style={[styles.columns, wide && styles.columnsWide]}>
          <View style={[styles.mainColumn, wide && styles.mainColumnWide]}>
          {workout.workout_exercises.length === 0 ? <Text style={styles.subtitle}>No exercises recorded yet.</Text> : null}
          {workout.workout_exercises.map(exercise => {
            const values = form.sets[exercise.id] ?? nextSetValues(exercise);
            return (
              <View key={exercise.id} style={styles.card}>
                <Text style={styles.eyebrow}>EXERCISE</Text>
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
                ) : <View style={styles.inlineAction}><Button title="Rename exercise" accessibilityLabel={`Edit exercise (${exercise.exercise_order}. ${exercise.exercise_name})`} variant="secondary"
                  onPress={() => beginExerciseEdit(exercise)} disabled={disabled || editing} /></View>}
                {exercise.workout_sets.length === 0 ? <Text style={styles.subtitle}>No sets recorded yet.</Text> : null}
                {exercise.workout_sets.map(set => (
                  <View key={set.id} style={styles.set}>
                    <Text style={[styles.subtitle, styles.grow]}>{`Set ${set.set_number}: ${set.reps} reps at ${set.weight} kg`}</Text>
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
                    ) : <Button title="Edit set" accessibilityLabel={`Edit set ${set.set_number} (${exercise.exercise_order}. ${exercise.exercise_name})`}
                      variant="secondary" onPress={() => beginSetEdit(exercise.id, set)} disabled={disabled || editing} />}
                  </View>
                ))}
                {!workout.completed_at ? (
                  <View style={styles.setEntry}>
                    <Text style={styles.smallTitle}>Log your next set</Text>
                    <View style={styles.formRow}>
                      <View style={styles.fieldColumn}><TextField label="Reps" accessibilityLabel={`Reps (${exercise.exercise_order}. ${exercise.exercise_name})`}
                        value={values.reps} onChangeText={value => changeSet(exercise.id, 'reps', value)}
                        keyboardType="number-pad" editable={!disabled && !editing} /></View>
                      <View style={styles.fieldColumn}><TextField label="Weight (kg)" accessibilityLabel={`Weight in kg (${exercise.exercise_order}. ${exercise.exercise_name})`}
                        value={values.weight} onChangeText={value => changeSet(exercise.id, 'weight', value)}
                        keyboardType="decimal-pad" editable={!disabled && !editing} /></View>
                    </View>
                    <View style={styles.sectionHeading}>
                      <Text style={[styles.hint, styles.grow]}>Enter 0 kg for an unweighted set.</Text>
                      <Button title="Save set" accessibilityLabel={`Save set (${exercise.exercise_order}. ${exercise.exercise_name})`}
                        onPress={() => addSet(exercise.id)} disabled={disabled || editing} />
                    </View>
                  </View>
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
            </View>
          ) : <Text style={styles.subtitle}>You can still edit this completed workout. Its completion time stays unchanged.</Text>}

          </View>
          <View style={[styles.sideColumn, wide && styles.sideColumnWide]}>
            <View style={[styles.card, styles.summaryCard]}>
              <Text style={styles.eyebrow}>YOUR SESSION AT A GLANCE</Text>
              <Text style={styles.cardTitle}>Workout summary</Text>
              <View style={styles.summaryRow}><Text style={styles.subtitle}>Exercises</Text><Text style={styles.summaryValue}>{workout.workout_exercises.length}</Text></View>
              <View style={styles.summaryRow}><Text style={styles.subtitle}>Logged sets</Text><Text style={styles.summaryValue}>{workout.workout_exercises.reduce((total, exercise) => total + exercise.workout_sets.length, 0)}</Text></View>
              {!workout.completed_at ? <>
                <Text style={styles.hint}>Log your sets as you go. When you are finished, complete your workout to update your progress.</Text>
                <Button title="Complete workout" onPress={() => api.mutate({ kind: 'complete' })} disabled={disabled || editing} />
              </> : <Text style={styles.hint}>This session is complete. Corrections to your sets will appear in your progress after refreshing.</Text>}
            </View>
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
          </View>
        </View>
      </> : null}

      <View style={styles.footer}>
        <Text style={[styles.hint, styles.grow]}>One session at a time. Your progress adds up.</Text>
        <Button title={loggingOut ? 'Logging out...' : 'Log out'} variant="secondary" onPress={handleLogout} disabled={loggingOut} />
      </View>
      {logoutError ? <Text style={styles.error} accessibilityRole="alert">{logoutError}</Text> : null}
    </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  container: { padding: 32, paddingTop: 16, paddingBottom: 48, gap: 26, width: '100%', maxWidth: 1240, alignSelf: 'center' },
  containerCompact: { padding: 16, paddingBottom: 32, gap: 22 },
  breadcrumbs: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 },
  breadcrumb: { minHeight: 44, justifyContent: 'center' },
  breadcrumbText: { color: colors.primary, fontSize: 12, fontWeight: '600' },
  pageHeading: { backgroundColor: colors.navy, borderRadius: radii.card, borderWidth: 1, borderColor: colors.navySurface, padding: 28, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 24 },
  headingCopy: { flex: 1, minWidth: 140, gap: 6 },
  heroEyebrow: { color: colors.onDarkMuted, fontSize: 10, fontWeight: '700', letterSpacing: 1.2, lineHeight: 17 },
  eyebrow: { color: colors.primary, fontSize: 10, fontWeight: '700', letterSpacing: 1.2, lineHeight: 17 },
  title: { color: colors.onDark, fontSize: 38, fontWeight: '800', letterSpacing: -1.2, lineHeight: 46 },
  intro: { color: colors.onDarkMuted, fontSize: 15, lineHeight: 24 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, maxWidth: '100%' },
  stats: { flexDirection: 'row', flexWrap: 'wrap', gap: 14 },
  stat: { flexGrow: 1, flexBasis: 200, padding: 20, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, borderRadius: 14, gap: 5 },
  statLabel: { color: colors.muted, fontSize: 10, fontWeight: '700', letterSpacing: 1, lineHeight: 17 },
  statNumber: { color: colors.primary, fontSize: 34, fontWeight: '700', lineHeight: 44, fontVariant: ['tabular-nums'] },
  columns: { gap: 24, alignItems: 'stretch', flexShrink: 0 },
  columnsWide: { flexDirection: 'row', alignItems: 'flex-start' },
  mainColumn: { minWidth: 0, gap: 18, flexShrink: 0 },
  mainColumnWide: { flex: 2 },
  sideColumn: { minWidth: 0, gap: 18, flexShrink: 0 },
  sideColumnWide: { flex: 1 },
  card: { ...surfaces.card, padding: 24, gap: 16, borderWidth: 1, borderColor: colors.border, borderRadius: 18, backgroundColor: colors.surface, minWidth: 0 },
  cardTitle: { fontSize: 22, lineHeight: 30, fontWeight: '700', color: colors.text, letterSpacing: -0.3 },
  smallTitle: { fontSize: 15, lineHeight: 23, fontWeight: '600', color: colors.text },
  sectionTitle: { fontSize: 25, fontWeight: '700', lineHeight: 33, color: colors.text, letterSpacing: -0.5 },
  subtitle: { fontSize: 14, lineHeight: 22, color: colors.muted },
  hint: { fontSize: 12, lineHeight: 20, color: colors.muted },
  activityCard: { gap: 18 },
  activityEmpty: { minHeight: 240, justifyContent: 'center' },
  note: { padding: 14, borderRadius: 11, backgroundColor: colors.background, gap: 8 },
  tip: { padding: 22, borderRadius: 16, backgroundColor: colors.surfaceMuted, gap: 10 },
  textAction: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start', paddingVertical: 8 },
  textActionLabel: { color: colors.primary, fontSize: 13, fontWeight: '600' },
  historySection: { gap: 18 },
  historyHeadingCopyCompact: { flexBasis: '100%', minWidth: 0 },
  sectionHeading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 14 },
  filters: { flexDirection: 'row', flexWrap: 'wrap', alignSelf: 'flex-start', gap: 4, padding: 4, borderRadius: 12, backgroundColor: colors.surfaceMuted },
  filter: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 18, paddingVertical: 11, borderRadius: 9 },
  filterSelected: { backgroundColor: colors.surface },
  filterLabel: { fontSize: 13, fontWeight: '500', color: colors.muted },
  filterLabelSelected: { color: colors.primary, fontWeight: '700' },
  historyList: { backgroundColor: colors.surface, borderRadius: 16, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
  historyRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 22, padding: 20, borderBottomWidth: 1, borderBottomColor: colors.border },
  historyRowCompact: { gap: 14, padding: 16 },
  historyDate: { flex: 1, minWidth: 210, flexDirection: 'row', alignItems: 'center', gap: 14 },
  sessionMark: { width: 42, height: 42, borderRadius: 12, backgroundColor: colors.surfaceMuted, justifyContent: 'center', alignItems: 'center' },
  activeMark: { backgroundColor: colors.surfaceMuted },
  sessionMarkText: { color: colors.primary, fontSize: 21, fontWeight: '600' },
  status: { alignSelf: 'center', color: colors.muted, fontSize: 11, fontWeight: '600', backgroundColor: colors.surfaceMuted, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 20 },
  activeStatus: { color: colors.primary, backgroundColor: colors.surfaceMuted },
  empty: { padding: 32, gap: 12, alignItems: 'center' },
  sessionBanner: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 16, padding: 20, backgroundColor: colors.surfaceMuted, borderRadius: 16 },
  summaryCard: { backgroundColor: colors.surfaceMuted },
  summaryRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  summaryValue: { color: colors.text, fontSize: 24, fontWeight: '700', fontVariant: ['tabular-nums'] },
  inlineAction: { alignSelf: 'flex-start', maxWidth: '100%' },
  set: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12, paddingVertical: 12, borderTopWidth: 1, borderColor: colors.border },
  setEntry: { gap: 14, borderTopWidth: 1, borderColor: colors.border, paddingTop: 18 },
  formRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 14 },
  fieldColumn: { flexGrow: 1, flexBasis: 130, minWidth: 0 },
  grow: { flex: 1, minWidth: 120 },
  editor: { gap: 12, padding: 16, borderRadius: 12, backgroundColor: colors.background, width: '100%' },
  footer: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 16, paddingTop: 22, borderTopWidth: 1, borderColor: colors.border },
  error: { fontSize: 14, lineHeight: 22, color: colors.error },
  success: { fontSize: 14, lineHeight: 22, color: colors.success },
});
