import { useCallback, useRef, useState } from 'react';
import { AppState, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import Button from '../components/Button';
import TextField from '../components/TextField';
import { colors } from '../constants/theme';
import { clearSession, getSession, getSessionGeneration, isSessionExpired, Session, SessionStorageError, verifySession } from '../lib/session';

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
  const logoutScope = useRef(0);
  const [session, setSession] = useState<Session | null>(null);
  const [checking, setChecking] = useState(true);
  const [sessionError, setSessionError] = useState('');
  const [retry, setRetry] = useState(0);

  const [goal, setGoal] = useState('');
  const [level, setLevel] = useState('');
  const [age, setAge] = useState('');
  const [height, setHeight] = useState('');
  const [weight, setWeight] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [message, setMessage] = useState('');
  const [logoutError, setLogoutError] = useState('');
  const [loggingOut, setLoggingOut] = useState(false);

  useFocusEffect(useCallback(() => {
    logoutScope.current++;
    setLoggingOut(false);
    let active = true;
    let invalidated = false;
    let revision = 0;
    let request: AbortController | undefined;
    let requestTimer: ReturnType<typeof setTimeout> | undefined;
    let expiryTimer: ReturnType<typeof setTimeout> | undefined;

    async function invalidate() {
      if (!active || invalidated) return;
      invalidated = true;
      logoutScope.current++;
      revision++;
      request?.abort();
      clearTimeout(requestTimer);
      clearTimeout(expiryTimer);
      setSession(null);
      setChecking(true);
      // Expiry/401 still signs out locally if persistent storage cannot be cleared.
      await clearSession().catch(() => {});
      if (active) router.replace('/login');
    }

    function scheduleExpiry(saved: Session) {
      clearTimeout(expiryTimer);
      if (isSessionExpired(saved)) {
        void invalidate();
      } else {
        // Clamp long delays to the timer limit; recheck the clock when it fires.
        expiryTimer = setTimeout(() => scheduleExpiry(saved),
          Math.min(saved.expires_at * 1000 - Date.now(), 2_147_483_647));
      }
    }

    async function checkSession() {
      if (!active || invalidated) return;
      const attempt = ++revision;
      request?.abort();
      clearTimeout(requestTimer);
      const controller = new AbortController();
      request = controller;
      setSession(null);
      setChecking(true);
      setSessionError('');
      try {
        const saved = await getSession();
        if (!active || attempt !== revision) return;
        if (!saved) {
          await invalidate();
          return;
        }
        scheduleExpiry(saved);
        if (invalidated) return;
        requestTimer = setTimeout(() => controller.abort(), 10_000);
        const verified = await verifySession(saved, controller.signal);
        if (!active || attempt !== revision) return;
        if (!verified) {
          await invalidate();
          return;
        }
        setSession(verified);
      } catch (error) {
        if (active && attempt === revision) {
          setSessionError(error instanceof SessionStorageError
            ? 'Unable to read your saved session. Check device storage and try again.'
            : 'Unable to verify your session right now. Check your connection and try again.');
        }
      } finally {
        if (active && attempt === revision) {
          clearTimeout(requestTimer);
          setChecking(false);
        }
      }
    }

    void checkSession();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void checkSession();
    });
    return () => {
      active = false;
      logoutScope.current++;
      revision++;
      request?.abort();
      clearTimeout(requestTimer);
      clearTimeout(expiryTimer);
      subscription?.remove();
      setSession(null);
      setChecking(true);
    };
  }, [router, retry]));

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
    if (!session || loggingOut) return;
    const access_token = session.access_token;
    const generation = getSessionGeneration();
    const scope = logoutScope.current;
    const isCurrent = () => scope === logoutScope.current && generation === getSessionGeneration();
    setLogoutError('');
    setLoggingOut(true);
    try {
      const res = await fetch(`${API_URL}/api/auth/logout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${access_token}` },
      });

      // Clear only this login, even if the screen has since lost focus.
      // 204 = logged out. 401 = token already invalid, so treat as logged out too.
      if (res.status === 204 || res.status === 401) {
        const cleared = await clearSession({ access_token, generation });
        if (cleared && isCurrent()) router.replace('/');
      } else if (isCurrent()) {
        setLogoutError(res.status === 429
          ? 'Too many attempts. Please wait a minute and try again.'
          : 'Log out is unavailable right now. Please try again later.');
      }
    } catch (error) {
      if (isCurrent()) {
        setLogoutError(error instanceof SessionStorageError
          ? 'Unable to clear your saved session. Check device storage and try again.'
          : "Can't reach the server. Is the backend running?");
      }
    } finally {
      if (scope === logoutScope.current) setLoggingOut(false);
    }
  }

  if (checking || !session) {
    return (
      <View style={styles.container}>
        <Text accessibilityRole={sessionError ? 'alert' : undefined}>
          {sessionError || 'Checking your session...'}
        </Text>
        {sessionError ? <Button title="Try again" onPress={() => setRetry((value) => value + 1)} /> : null}
      </View>
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>Your fitness profile</Text>
      <Text style={styles.subtitle}>Logged in as {session.user.email}</Text>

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