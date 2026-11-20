import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import Button from '../components/Button';
import SessionStatus from '../components/SessionStatus';
import { colors } from '../constants/theme';
import { useAuthenticatedSession } from '../hooks/useAuthenticatedSession';

export default function DashboardScreen() {
  const router = useRouter();
  const { session, checking, sessionError, retrySession, logoutError, loggingOut, handleLogout } = useAuthenticatedSession();

  if (checking || !session) {
    return <SessionStatus error={sessionError} onRetry={retrySession} />;
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>Your dashboard</Text>
      <Text style={styles.subtitle}>Logged in as {session.user.email}</Text>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Your fitness profile</Text>
        <Text style={styles.subtitle}>View your fitness profile.</Text>
        <Button title="Profile" onPress={() => router.push('/profile')} disabled={loggingOut} />
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Workouts</Text>
        <Text style={styles.subtitle}>Log exercises and sets, resume a workout, or view recent sessions.</Text>
        <Button title="Workouts" variant="secondary" onPress={() => router.push('/workouts')} disabled={loggingOut} />
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Food budget</Text>
        <Text style={styles.subtitle}>Track food purchases, plan your weekly budget and see what is left to spend.</Text>
        <Button title="Budget" variant="secondary" onPress={() => router.push('/budget')} disabled={loggingOut} />
      </View>

      <Button title={loggingOut ? 'Logging out...' : 'Log out'} variant="secondary"
        onPress={handleLogout} disabled={loggingOut} />
      {logoutError ? <Text style={styles.error} accessibilityRole="alert">{logoutError}</Text> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 16, width: '100%', maxWidth: 480, alignSelf: 'center' },
  title: { fontSize: 26, fontWeight: '700', color: colors.text },
  subtitle: { fontSize: 15, lineHeight: 21, color: colors.muted },
  card: { padding: 16, gap: 12, borderWidth: 1, borderColor: colors.border, borderRadius: 10, backgroundColor: colors.surface },
  cardTitle: { fontSize: 17, fontWeight: '600', color: colors.text },
  error: { fontSize: 13, color: colors.error },
});