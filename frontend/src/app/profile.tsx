import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import Button from '../components/Button';
import TextField from '../components/TextField';
import { colors } from '../constants/theme';
import { useAuthenticatedSession } from '../hooks/useAuthenticatedSession';
import SessionStatus from '../components/SessionStatus';
import { GOALS, LEVELS, useProfile } from '../hooks/useProfile';

export default function ProfileScreen() {
  const router = useRouter();
  const { session, checking, sessionError, retrySession, logoutError, loggingOut, handleLogout } = useAuthenticatedSession();

  const profile = useProfile(session, retrySession);
  const { form, errors } = profile;
  const disabled = profile.loading || profile.saving || loggingOut;

  if (checking || !session) {
    return <SessionStatus error={sessionError} onRetry={retrySession} />;
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>Your fitness profile</Text>
      <Text style={styles.subtitle}>Logged in as {session.user.email}</Text>
      <Button title="Dashboard" variant="secondary" onPress={() => router.navigate('/dashboard')} disabled={loggingOut} />

      {profile.loading ? <Text style={styles.subtitle}>Loading your profile...</Text> : null}
      {profile.error ? <Text style={styles.error} accessibilityRole="alert">{profile.error}</Text> : null}
      {profile.loadFailed && profile.error ? (
        <Button title="Retry loading profile" onPress={profile.retryLoad} disabled={profile.loading || loggingOut} />
      ) : null}

      {profile.loaded ? (
        <>
          <OptionGroup label="Goal" options={GOALS} value={form.goal} onChange={(value) => profile.change('goal', value)} error={errors.goal} disabled={disabled} />
          <OptionGroup label="Fitness level" options={LEVELS} value={form.level} onChange={(value) => profile.change('level', value)} error={errors.level} disabled={disabled} />

          <TextField label="Age" value={form.age} onChangeText={(value) => profile.change('age', value)} keyboardType="number-pad" error={errors.age} editable={!disabled} />
          <TextField label="Height (cm)" value={form.height} onChangeText={(value) => profile.change('height', value)} keyboardType="decimal-pad" error={errors.height} editable={!disabled} />
          <TextField label="Weight (kg)" value={form.weight} onChangeText={(value) => profile.change('weight', value)} keyboardType="decimal-pad" error={errors.weight} editable={!disabled} />

          <Button title={profile.saving ? 'Saving profile...' : 'Save profile'} onPress={profile.save} disabled={disabled} />
          {profile.message ? <Text style={styles.success} accessibilityLiveRegion="polite">{profile.message}</Text> : null}
        </>
      ) : null}

      <Button title="BMR Calculator" variant="secondary" onPress={() => router.push('/bmrcalculator')} disabled={loggingOut} />

      <View style={styles.divider} />

      <Button
        title={loggingOut ? 'Logging out...' : 'Log out'}
        variant="secondary"
        onPress={handleLogout}
        disabled={loggingOut}
      />
      {logoutError ? <Text style={styles.error}>{logoutError}</Text> : null}
    </ScrollView>
  );
}

type OptionGroupProps = {
  label: string;
  options: string[];
  value: string;
  onChange: (value: string) => void;
  error?: string;
  disabled?: boolean;
};

function OptionGroup({ label, options, value, onChange, error, disabled }: OptionGroupProps) {
  return (
    <View style={styles.group}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.options}>
        {options.map((option) => {
          const selected = option === value;
          return (
            <Pressable
              key={option}
              onPress={() => onChange(option)}
              disabled={disabled}
              accessibilityState={{ selected, disabled }}
              style={[styles.option, selected && styles.optionSelected]}
            >
              <Text style={[styles.optionText, selected && styles.optionTextSelected]}>{option}</Text>
            </Pressable>
          );
        })}
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 16, width: '100%', maxWidth: 480, alignSelf: 'center' },
  title: { fontSize: 26, fontWeight: '700', color: colors.text },
  subtitle: { fontSize: 15, color: colors.muted },
  group: { gap: 8 },
  label: { fontSize: 15, fontWeight: '600', color: colors.text },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  option: {
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  optionSelected: { backgroundColor: colors.primary, borderColor: colors.primary },
  optionText: { color: colors.text },
  optionTextSelected: { color: colors.primaryText, fontWeight: '600' },
  divider: { height: 1, backgroundColor: colors.border, marginVertical: 8 },
  error: { fontSize: 13, color: colors.error },
  success: { color: colors.success, fontSize: 15 },
});
