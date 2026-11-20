import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import Button from '../components/Button';
import TextField from '../components/TextField';
import { colors } from '../constants/theme';
import { useAuthenticatedSession } from '../hooks/useAuthenticatedSession';
import SessionStatus from '../components/SessionStatus';

const GOALS = ['Lose weight', 'Build muscle', 'Get fitter'];
const LEVELS = ['Beginner', 'Intermediate', 'Advanced'];

type Errors = { goal?: string; level?: string; age?: string; height?: string; weight?: string };

function checkNumber(value: string, min: number, max: number, name: string) {
  const number = Number(value);
  if (value.trim() === '' || Number.isNaN(number) || number < min || number > max) {
    return `Enter a ${name} between ${min} and ${max}.`;
  }
  return undefined;
}

export default function ProfileScreen() {
  const router = useRouter();
  const { session, checking, sessionError, retrySession, logoutError, loggingOut, handleLogout } = useAuthenticatedSession();

  const [goal, setGoal] = useState('');
  const [level, setLevel] = useState('');
  const [age, setAge] = useState('');
  const [height, setHeight] = useState('');
  const [weight, setWeight] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [message, setMessage] = useState('');

  function handleSave() {
    const found: Errors = {
      goal: goal ? undefined : 'Choose a goal.',
      level: level ? undefined : 'Choose your fitness level.',
      age: checkNumber(age, 13, 100, 'age'),
      height: checkNumber(height, 100, 250, 'height in cm'),
      weight: checkNumber(weight, 30, 300, 'weight in kg'),
    };
    setErrors(found);

    if (Object.values(found).some(Boolean)) {
      setMessage('');
      return;
    }
    // TODO: send the profile to Rakib's profile endpoint once it's merged
    setMessage('Saved! (This will be stored once the backend is connected.)');
  }

  if (checking || !session) {
    return <SessionStatus error={sessionError} onRetry={retrySession} />;
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>Your fitness profile</Text>
      <Text style={styles.subtitle}>Logged in as {session.user.email}</Text>
      <Button title="Dashboard" variant="secondary" onPress={() => router.dismissTo('/dashboard')} disabled={loggingOut} />

      <OptionGroup label="Goal" options={GOALS} value={goal} onChange={setGoal} error={errors.goal} />
      <OptionGroup label="Fitness level" options={LEVELS} value={level} onChange={setLevel} error={errors.level} />

      <TextField label="Age" value={age} onChangeText={setAge} keyboardType="number-pad" error={errors.age} />
      <TextField label="Height (cm)" value={height} onChangeText={setHeight} keyboardType="decimal-pad" error={errors.height} />
      <TextField label="Weight (kg)" value={weight} onChangeText={setWeight} keyboardType="decimal-pad" error={errors.weight} />

      <Button title="Save profile" onPress={handleSave} />
      {message ? <Text style={styles.success}>{message}</Text> : null}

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
};

function OptionGroup({ label, options, value, onChange, error }: OptionGroupProps) {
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
