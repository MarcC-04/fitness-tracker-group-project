import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import IconBadge from './IconBadge';
import { colors, radii, spacing, surfaces, typography } from '../constants/theme';

type Props = { title: string; children: ReactNode };
export default function AuthLayout({ title, children }: Props) {
  const { width, fontScale } = useWindowDimensions();
  const wide = width >= 900 && fontScale < 1.4;
  return <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : Platform.OS === 'android' ? 'height' : undefined}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll}>
      <View testID={wide ? 'auth-wide' : 'auth-stacked'} style={[styles.layout, wide && styles.wide]}>
        <View style={[styles.intro, wide && styles.introWide]}>
          <Text accessibilityLabel="GetFitGetRich" style={[styles.brand, wide && styles.brandWide]}>getfit<Text style={styles.brandAccent}>getrich</Text></Text>
          <Text style={styles.tagline}>Your training, food and budget. Together.</Text>
          {wide ? <View style={styles.features}>
            {([['barbell-outline', 'Workouts'], ['restaurant-outline', 'Food log'], ['wallet-outline', 'Budget']] as const).map(([name,label]) => <View key={label} style={styles.feature}><IconBadge name={name} inverse /><Text style={styles.featureText}>{label}</Text></View>)}
          </View> : null}
        </View>
        <View style={[styles.form, wide && styles.formWide]}>
          <IconBadge name="barbell-outline" />
          <Text accessibilityRole="header" style={styles.title}>{title}</Text>
          {children}
        </View>
      </View>
    </ScrollView>
  </KeyboardAvoidingView>;
}
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.navy },
  scroll: { flexGrow: 1, padding: spacing.lg },
  layout: { width: '100%', maxWidth: 1160, alignSelf: 'center', flexGrow: 1, justifyContent: 'center', gap: spacing.xl, paddingVertical: spacing.xl },
  wide: { flexDirection: 'row', alignItems: 'center', gap: 80, padding: spacing.xxl },
  intro: { gap: spacing.md },
  introWide: { flex: 1, minWidth: 0, gap: spacing.xl },
  brand: { fontSize: 30, lineHeight: 40, fontWeight: '700', letterSpacing: -1, color: colors.onDark },
  brandWide: { fontSize: 46, lineHeight: 56 },
  brandAccent: { color: colors.accent },
  tagline: { fontSize: 17, lineHeight: 26, color: colors.onDarkMuted, maxWidth: 380 },
  features: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xl, marginTop: spacing.xxl },
  feature: { gap: spacing.md, alignItems: 'center' },
  featureText: { ...typography.body, color: colors.onDark },
  form: { ...surfaces.card, borderRadius: radii.card, gap: spacing.xl },
  formWide: { width: 460, padding: spacing.xxl },
  title: { ...typography.title, color: colors.text },
});
