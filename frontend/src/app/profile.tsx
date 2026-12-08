import { useState } from 'react';
import { useRouter } from 'expo-router';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Button from '../components/Button';
import TextField from '../components/TextField';
import IconBadge from '../components/IconBadge';
import { colors, radii, spacing, surfaces, typography } from '../constants/theme';
import { useAuthenticatedSession } from '../hooks/useAuthenticatedSession';
import SessionStatus from '../components/SessionStatus';
import { GOALS, LEVELS, useProfile } from '../hooks/useProfile';

export default function ProfileScreen() {
  const router = useRouter();
  const { width, fontScale } = useWindowDimensions();
  const wide = width >= 1000 && fontScale < 1.4;
  const [focusedOption, setFocusedOption] = useState('');
  const { session, checking, sessionError, retrySession, logoutError, loggingOut, handleLogout } = useAuthenticatedSession();

  const profile = useProfile(session, retrySession);
  const { form, errors } = profile;
  const disabled = profile.loading || profile.saving || loggingOut;

  if (checking || !session) {
    return <SessionStatus error={sessionError} onRetry={retrySession} />;
  }

  return <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : Platform.OS === 'android' ? 'height' : undefined} keyboardVerticalOffset={88}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.container, !wide && styles.narrow]}>
      <View style={styles.pageHeading}><IconBadge name="person-outline" /><View style={styles.shrink}>
        <Text accessibilityRole="header" style={styles.title}>Your fitness profile</Text>
        <Text style={styles.subtitle}>Manage your fitness details and training goals.</Text>
      </View></View>
      <View style={[styles.account, wide && styles.accountWide]}>
        <IconBadge name="person-outline" inverse />
        <View style={styles.shrink}><Text style={styles.accountLabel}>YOUR ACCOUNT</Text><Text style={styles.email}>{session.user.email}</Text></View>
        <Text style={styles.accountHint}>{profile.dirty ? 'Unsaved changes' : 'Your details, ready to update'}</Text>
      </View>
      {profile.loading ? <Text style={styles.subtitle}>Loading your profile...</Text> : null}
      {profile.error ? <Text style={styles.error} accessibilityRole="alert">{profile.error}</Text> : null}
      {profile.loadFailed && profile.error ? <Button title="Retry loading profile" onPress={profile.retryLoad} disabled={profile.loading || loggingOut} /> : null}
      {profile.loaded ? <>
        <View testID={wide ? 'profile-wide' : 'profile-stacked'} style={[styles.groups, wide && styles.groupsWide]}>
          <View style={styles.card}>
            <View style={styles.pageHeading}><IconBadge name="flag-outline" /><Text accessibilityRole="header" style={styles.sectionTitle}>Training goals</Text></View>
            <OptionGroup label="Goal" options={GOALS} value={form.goal} onChange={(value) => profile.change('goal', value)} error={errors.goal} disabled={disabled} focused={focusedOption} onFocus={setFocusedOption} />
            <OptionGroup label="Fitness level" options={LEVELS} value={form.level} onChange={(value) => profile.change('level', value)} error={errors.level} disabled={disabled} focused={focusedOption} onFocus={setFocusedOption} />
          </View>
          <View style={styles.card}>
            <View style={styles.pageHeading}><IconBadge name="body-outline" /><Text accessibilityRole="header" style={styles.sectionTitle}>Personal details</Text></View>
            <TextField label="Age" value={form.age} onChangeText={(value) => profile.change('age', value)} keyboardType="number-pad" error={errors.age} editable={!disabled} />
            <View style={styles.fields}>
              <View style={styles.field}><TextField label="Height (cm)" value={form.height} onChangeText={(value) => profile.change('height', value)} keyboardType="decimal-pad" error={errors.height} editable={!disabled} /></View>
              <View style={styles.field}><TextField label="Weight (kg)" value={form.weight} onChangeText={(value) => profile.change('weight', value)} keyboardType="decimal-pad" error={errors.weight} editable={!disabled} /></View>
            </View>
          </View>
        </View>
        <View style={styles.saveBar}><Text style={styles.subtitle}>{profile.dirty ? 'Save to apply your changes.' : 'Update your details whenever your goals change.'}</Text>
          <Button title={profile.saving ? 'Saving profile...' : 'Save profile'} icon="checkmark-outline" onPress={profile.save} disabled={disabled} />
        </View>
        {profile.message ? <Text style={styles.success} accessibilityLiveRegion="polite">{profile.message}</Text> : null}
      </> : null}
      <View style={styles.tools}>
        <View style={styles.pageHeading}><IconBadge name="construct-outline" small /><View style={styles.shrink}>
          <Text accessibilityRole="header" style={styles.sectionTitle}>Fitness tools</Text>
          <Text style={styles.subtitle}>Estimate your resting energy needs or ask Greg a fitness question.</Text>
        </View></View>
        <View style={styles.toolActions}>
          <View style={styles.toolAction}><Button title="BMR Calculator" icon="calculator-outline" variant="secondary" onPress={() => router.push('/bmrcalculator')} disabled={loggingOut} /></View>
          <View style={styles.toolAction}><Button title="AI Fitness Coach" icon="chatbubbles-outline" variant="secondary" onPress={() => router.push('/aisupportbot')} disabled={loggingOut} /></View>
        </View>
      </View>
      <View style={styles.footer}>
        <Button title="Info & help" icon="information-circle-outline" variant="quiet" onPress={() => router.push('/info')} disabled={loggingOut} />
        <Button title={loggingOut ? 'Logging out...' : 'Log out'} icon="log-out-outline" variant="quiet" onPress={handleLogout} disabled={loggingOut} />
      </View>
      {logoutError ? <Text style={styles.error} accessibilityRole="alert">{logoutError}</Text> : null}
    </ScrollView>
  </KeyboardAvoidingView>;
}

type OptionGroupProps = {
  label: string;
  options: string[];
  value: string;
  onChange: (value: string) => void;
  error?: string;
  disabled?: boolean;
  focused: string;
  onFocus: (value: string) => void;
};

function OptionGroup({ label, options, value, onChange, error, disabled, focused, onFocus }: OptionGroupProps) {
  return (
    <View style={styles.group}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.options}>
        {options.map((option) => {
          const selected = option === value;
          return (
            <Pressable
              key={option}
              accessibilityRole="button" accessibilityLabel={option}
              onFocus={() => onFocus(option)} onBlur={() => onFocus('')}
              onPress={() => onChange(option)}
              disabled={disabled}
              accessibilityState={{ selected, disabled }}
              style={[styles.option, selected && styles.optionSelected, focused === option && styles.optionFocused]}
            >
              <Text style={[styles.optionText, selected && styles.optionTextSelected]}>{selected ? `✓ ${option}` : option}</Text>
            </Pressable>
          );
        })}
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  container: { ...surfaces.page },
  narrow: { padding: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.lg },
  pageHeading: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
  title: { ...typography.title, color: colors.text },
  subtitle: { ...typography.body, color: colors.muted },
  sectionTitle: { ...typography.section, color: colors.text, flexShrink: 1 },
  shrink: { flex: 1, minWidth: 0, gap: spacing.sm },
  account: { ...surfaces.hero, gap: spacing.lg, padding: spacing.xl },
  accountWide: { flexDirection: 'row', alignItems: 'center' },
  accountLabel: { ...typography.eyebrow, color: colors.onDarkMuted },
  email: { fontSize: 20, lineHeight: 28, fontWeight: '600', color: colors.onDark, flexShrink: 1 },
  accountHint: { ...typography.caption, color: colors.onDarkMuted },
  groups: { gap: spacing.xl },
  groupsWide: { flexDirection: 'row', alignItems: 'flex-start' },
  card: { ...surfaces.card, flex: 1 },
  group: { gap: spacing.md },
  label: { fontSize: 13, fontWeight: '600', color: colors.text },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  option: { maxWidth: '100%', minHeight: 44, paddingVertical: 10, paddingHorizontal: 14, borderRadius: radii.control,
    borderWidth: 2, borderColor: colors.border, backgroundColor: colors.inputSurface, justifyContent: 'center' },
  optionSelected: { backgroundColor: colors.surfaceMuted, borderColor: colors.primary },
  optionFocused: { borderColor: colors.text },
  optionText: { color: colors.text, fontSize: 14, flexShrink: 1 },
  optionTextSelected: { color: colors.primary, fontWeight: '700' },
  fields: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.lg },
  field: { flexGrow: 1, flexShrink: 1, flexBasis: 180, minWidth: 0 },
  saveBar: { ...surfaces.card, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center' },
  tools: { ...surfaces.card },
  toolActions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  toolAction: { flexGrow: 1, flexBasis: 240, minWidth: 0 },
  footer: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: spacing.md,
    borderTopWidth: 1, borderTopColor: colors.border, paddingTop: spacing.md },
  error: { ...typography.body, color: colors.error },
  success: { ...typography.body, color: colors.success },
});
