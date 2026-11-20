import { ScrollView, StyleSheet, Text } from 'react-native';
import { useRouter } from 'expo-router';
import Button from '../components/Button';
import SessionStatus from '../components/SessionStatus';
import { colors } from '../constants/theme';
import { useAuthenticatedSession } from '../hooks/useAuthenticatedSession';

export default function WorkoutsScreen() {
  const router = useRouter();
  const { session, checking, sessionError, retrySession } = useAuthenticatedSession();

  if (checking || !session) {
    return <SessionStatus error={sessionError} onRetry={retrySession} />;
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>Workouts</Text>
      <Text style={styles.subtitle}>Workout logging and history are not available yet.</Text>
      <Button title="Back to Dashboard" variant="secondary" onPress={() => router.dismissTo('/dashboard')} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 16, width: '100%', maxWidth: 480, alignSelf: 'center' },
  title: { fontSize: 26, fontWeight: '700', color: colors.text },
  subtitle: { fontSize: 15, lineHeight: 21, color: colors.muted },
});
