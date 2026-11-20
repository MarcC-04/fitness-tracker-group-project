import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import Button from '../components/Button';
import { colors } from '../constants/theme';
import { useAuthenticatedSession } from '../hooks/useAuthenticatedSession';
import SessionStatus from '../components/SessionStatus';

const API_URL = process.env.EXPO_PUBLIC_API_URL;

const features = [
  {
    title: 'Plan and log workouts',
    text: 'Build routines, record your sets and reps, and look back at your workout history.',
  },
  {
    title: 'Track your nutrition',
    text: 'Log your meals and see your calories and macros against your daily targets.',
  },
  {
    title: 'Watch your food spending',
    text: 'Record what you spend on food and stay within your weekly budget.',
  },
];

export default function HomeScreen() {
  const router = useRouter();
  const { session, checking, sessionError, retrySession } = useAuthenticatedSession(true);
  const [backendOk, setBackendOk] = useState<boolean | null>(null);

  useEffect(() => {
    if (checking || session || sessionError) return;
    let active = true;
    fetch(`${API_URL}/api/health`)
      .then((res) => { if (active) setBackendOk(res.ok); })
      .catch(() => { if (active) setBackendOk(false); });
    return () => { active = false; };
  }, [checking, session, sessionError]);

  if (checking || session || sessionError) {
    return <SessionStatus error={sessionError} onRetry={retrySession} />;
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>Train, eat and spend smarter</Text>
      <Text style={styles.subtitle}>
        One place to plan your workouts, track what you eat and keep your food budget on track.
      </Text>

      <View style={styles.actions}>
        <Button title="Create an account" onPress={() => router.push('/signup')} />
        <Button title="Log in" variant="secondary" onPress={() => router.push('/login')} />
      </View>

      {features.map((feature) => (
        <View key={feature.title} style={styles.card}>
          <Text style={styles.cardTitle}>{feature.title}</Text>
          <Text style={styles.cardText}>{feature.text}</Text>
        </View>
      ))}

      <Text style={styles.status}>
        Backend: {backendOk === null ? 'checking...' : backendOk ? 'connected' : 'not reachable'}
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 16, width: '100%', maxWidth: 720, alignSelf: 'center' },
  title: { fontSize: 32, fontWeight: '700', color: colors.text },
  subtitle: { fontSize: 17, lineHeight: 24, color: colors.muted },
  actions: { gap: 12, marginVertical: 8 },
  card: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    padding: 16,
    gap: 6,
  },
  cardTitle: { fontSize: 17, fontWeight: '600', color: colors.text },
  cardText: { fontSize: 15, lineHeight: 21, color: colors.muted },
  status: { marginTop: 8, fontSize: 13, color: colors.muted },
});