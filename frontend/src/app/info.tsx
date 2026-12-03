import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import Button from '../components/Button';
import { colors } from '../constants/theme';

const features = [
  'Plan and log your workouts',
  'Track your weekly food spending',
  'Keep your fitness goal and details in one profile',
];

export default function InfoScreen() {
  const router = useRouter();

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View style={styles.card}>
        <Text style={styles.heading}>About GetFitGetRich</Text>
        <Text style={styles.text}>
          GetFitGetRich helps you stay on top of your fitness and your food budget in one app.
        </Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.heading}>What you can do</Text>
        {features.map((feature) => (
          <Text key={feature} style={styles.text}>• {feature}</Text>
        ))}
      </View>

      <View style={styles.card}>
        <Text style={styles.heading}>Account</Text>
        <Text style={styles.text}>Update your details or log out from your profile.</Text>
        <Button title="Go to Profile" variant="secondary" onPress={() => router.push('/profile')} />
      </View>

      <View style={styles.card}>
        <Text style={styles.heading}>Help and feedback</Text>
        <Text style={styles.text}>
          Found a problem or have an idea? Let the Group 03 team know.
        </Text>
      </View>

      <Text style={styles.footer}>Version 1.0 · Made by CS353 Group 03</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 16, width: '100%', maxWidth: 560, alignSelf: 'center' },
  card: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    padding: 16,
    gap: 8,
  },
  heading: { fontSize: 18, fontWeight: '700', color: colors.text },
  text: { fontSize: 15, lineHeight: 22, color: colors.muted },
  footer: { fontSize: 13, color: colors.muted, textAlign: 'center', marginTop: 8 },
});