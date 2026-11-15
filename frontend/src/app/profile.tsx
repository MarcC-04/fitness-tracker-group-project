import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import Button from '../components/Button';
import TextField from '../components/TextField';
import { colors } from '../constants/theme';
import { clearSession, getSession, Session } from '../lib/session';

const API_URL = process.env.EXPO_PUBLIC_API_URL;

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
  const [session, setSession] = useState<Session | null>(null);
  const [checking, setChecking] = useState(true);

  const [goal, setGoal] = useState('');
  const [level, setLevel] = useState('');
  const [age, setAge] = useState('');
  const [height, setHeight] = useState('');
  const [weight, setWeight] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [message, setMessage] = useState('');
  const [logoutError, setLogoutError] = useState('');
  const [loggingOut, setLoggingOut] = useState(false);

  // Only logged-in users can see this page
  useEffect(() => {
    getSession().then((saved) => {
      if (!saved) {
        router.replace('/login');
      } else {
        setSession(saved);
        setChecking(false);
      }
    });
  }, []);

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

  async function handleLogout() {
    if (!session) return;
    setLogoutError('');
    setLoggingOut(true);
    try {
      const res = await fetch(`${API_URL}/api/auth/logout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}` },
      });

      // 204 = logged out. 401 = token already invalid, so treat as logged out too.
      if (res.status === 204 || res.status === 401) {
        await clearSession();
        router.replace('/');
      } else if (res.status === 429) {
        setLogoutError('Too many attempts. Please wait a minute and try again.');
      } else {
        setLogoutError('Log out is unavailable right now. Please try again later.');
      }
    } catch {
      setLogoutError("Can't reach the server. Is the backend running?");
    } finally {
      setLoggingOut(false);
    }
  }

  if (checking) return null;

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>Your fitness profile</Text>
      <Text style={styles.subtitle}>Logged in as {session?.user.email}</Text>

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