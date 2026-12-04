import { ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useRouter } from 'expo-router';
import Button from '../components/Button';
import IconBadge from '../components/IconBadge';
import { colors, spacing, surfaces, typography } from '../constants/theme';

const features = [
  { icon: 'barbell-outline', title: 'Track your training', text: 'Start and resume workouts, record exercises and sets, and reuse saved templates. Review completed sessions in Workout Progress.', action: 'Open Workouts', route: '/workouts' },
  { icon: 'restaurant-outline', title: 'Log what you eat', text: 'Search saved foods or Open Food Facts, enter a portion, and see daily calories, protein, carbs and fat. You can also create a food manually.', action: 'Open Food Log', route: '/food-log' },
  { icon: 'wallet-outline', title: 'Manage food spending', text: 'Set a repeating weekly target and record actual food purchases. Spin Your Savings suggests a treat or saving, using your current balance.', action: 'Open Budget', route: '/budget' },
] as const;

export default function InfoScreen() {
  const router = useRouter();
  const { width, fontScale } = useWindowDimensions();
  const wide = width >= 1000 && fontScale < 1.4;
  return <ScrollView contentContainerStyle={[styles.container, !wide && styles.narrow]}>
    <View style={styles.heading}><IconBadge name="information-circle-outline" /><View style={styles.copy}>
      <Text accessibilityRole="header" style={styles.title}>About GetFitGetRich</Text><Text style={styles.body}>How your training, food diary and budget fit together.</Text>
    </View></View>
    <View style={styles.hero}><Text accessibilityRole="header" style={[styles.heroTitle, !wide && styles.heroTitleNarrow]}>Fitness, food & spending.</Text>
      <Text style={styles.heroBody}>Track workouts, log food portions and record purchases. Each view shows a different part of your week.</Text>
    </View>
    <View style={[styles.grid, wide && styles.row]}>
      {features.map(feature => <View key={feature.title} style={styles.card}>
        <IconBadge name={feature.icon} /><Text accessibilityRole="header" style={styles.sectionTitle}>{feature.title}</Text><Text style={styles.body}>{feature.text}</Text>
        <View style={styles.action}><Button title={feature.action} variant="secondary" onPress={() => router.push(feature.route)} /></View>
      </View>)}
    </View>
    <View style={[styles.grid, wide && styles.row]}>
      <View style={styles.card}><View style={styles.heading}><IconBadge name="layers-outline" /><Text accessibilityRole="header" style={[styles.sectionTitle, styles.copy]}>Food data & your account</Text></View>
        <Text style={styles.body}>Your food diary records portions eaten. Your budget records money spent. Logging food does not automatically create a purchase.</Text>
        <Text style={styles.body}>Food logs and purchases belong to your account. Foods added to the shared catalogue can be used by other users. Open Food Facts is crowd-sourced; check nutrition against the product label.</Text>
      </View>
      <View style={styles.card}><View style={styles.heading}><IconBadge name="help-circle-outline" /><Text accessibilityRole="header" style={[styles.sectionTitle, styles.copy]}>Account, help & feedback</Text></View>
        <Text style={styles.body}>Update your fitness goal and details, or log out, from Profile.</Text>
        <Button title="Go to Profile" variant="secondary" onPress={() => router.push('/profile')} />
        <Text style={styles.body}>Found a problem or have an idea? Let the Group 03 team know. Include the screen and what you were trying to do.</Text>
      </View>
    </View>
    <Text style={styles.footer}>Version 1.0 · Made by CS353 Group 03</Text>
  </ScrollView>;
}
const styles = StyleSheet.create({
  container: { ...surfaces.page },
  narrow: { padding: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.lg },
  heading: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
  copy: { flex: 1, minWidth: 0, gap: spacing.xs },
  title: { ...typography.title, color: colors.text },
  hero: { ...surfaces.hero },
  heroTitle: { ...typography.title, color: colors.onDark },
  heroTitleNarrow: { fontSize: 24, lineHeight: 32 },
  heroBody: { ...typography.body, color: colors.onDarkMuted, maxWidth: 720 },
  grid: { gap: spacing.xl },
  row: { flexDirection: 'row', alignItems: 'stretch' },
  card: { ...surfaces.card, flex: 1 },
  sectionTitle: { ...typography.section, color: colors.text },
  body: { ...typography.body, color: colors.muted },
  action: { marginTop: 'auto', paddingTop: spacing.sm },
  footer: { ...typography.caption, color: colors.muted, textAlign: 'center' },
});
