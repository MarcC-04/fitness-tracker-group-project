import { useState } from "react";
import { Stack } from "expo-router";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { colors, radii, spacing, surfaces, typography } from "../constants/theme";
import Button from "../components/Button";
import TextField from "../components/TextField";
import IconBadge from "../components/IconBadge";
import SessionStatus from "../components/SessionStatus";
import { useAuthenticatedSession } from "../hooks/useAuthenticatedSession";
import { useBmrProfile } from "../hooks/useBmrProfile";
import { getSessionGeneration } from "../lib/session";

type HeightUnit = "imperial" | "metric";
type WeightUnit = "imperial" | "metric";

type Parts = { major: string; minor: string };
type Draft = {
  owner: string; age: string | null; gender: "Male" | "Female" | "";
  heightUnit: HeightUnit; height: Parts | null; weightUnit: WeightUnit; weight: Parts | null;
  message: string; isError: boolean; resultKey: string;
};
const newDraft = (owner: string): Draft => ({ owner, age: null, gender: '', heightUnit: 'metric', height: null,
  weightUnit: 'metric', weight: null, message: '', isError: false, resultKey: '' });
const numberText = (value: number) => String(Number(value.toFixed(6)));

function splitMeasurement(value: number | undefined, unit: HeightUnit, kind: 'height' | 'weight'): Parts {
  if (value === undefined) return { major: '', minor: '' };
  if (unit === 'metric' && kind === 'weight') return { major: numberText(value), minor: '' };
  const majorSize = unit === 'metric' ? 100 : kind === 'height' ? 30.48 : 6.35029318;
  const minorSize = unit === 'metric' ? 1 : kind === 'height' ? 2.54 : 0.45359237;
  const totalMinor = Number((value / minorSize).toFixed(6));
  const minorPerMajor = Math.round(majorSize / minorSize);
  const major = Math.floor(totalMinor / minorPerMajor);
  let minor = Number(numberText(totalMinor - major * minorPerMajor));
  // Decimal display rounding must not move valid boundary measurements outside
  // the existing calculator range when they are reconstructed in another unit.
  const converted = major * majorSize + minor * minorSize;
  const min = kind === 'height' ? 50 : 10, max = kind === 'height' ? 300 : 500;
  if (value >= min && converted < min) minor += 0.000001;
  if (value <= max && converted > max) minor -= 0.000001;
  return { major: String(major), minor: numberText(minor) };
}

function measurementValue(parts: Parts, unit: HeightUnit, kind: 'height' | 'weight'): number | undefined {
  if (!parts.major.trim()) return undefined;
  const major = Number(parts.major), minor = Number(parts.minor || '0');
  if (!Number.isFinite(major) || !Number.isFinite(minor) || major < 0 || minor < 0) return undefined;
  return kind === 'height' ? (unit === 'metric' ? major * 100 + minor : major * 30.48 + minor * 2.54)
    : unit === 'metric' ? major : major * 6.35029318 + minor * 0.45359237;
}

export default function BmrCalculator() {
  const { width, fontScale } = useWindowDimensions();
  const wide = width >= 900 && fontScale < 1.4;
  const [focusedChoice, setFocusedChoice] = useState('');
  const { session, checking, sessionError, retrySession } = useAuthenticatedSession();
  const profile = useBmrProfile(session, retrySession);
  const owner = session ? getSessionGeneration() + ':' + session.user.id + ':' + session.access_token : '';
  const [draft, setDraft] = useState(newDraft(''));
  const form = draft.owner === owner ? draft : newDraft(owner);
  const age = form.age ?? (profile.values.age === undefined ? '' : String(profile.values.age));
  const { gender, heightUnit, weightUnit, isError } = form;
  const height = form.height ?? splitMeasurement(profile.values.height, heightUnit, 'height');
  const weight = form.weight ?? splitMeasurement(profile.values.weight, weightUnit, 'weight');
  const { major: heightMajor, minor: heightMinor } = height;
  const { major: weightMajor, minor: weightMinor } = weight;
  const resultKey = [age, gender, heightUnit, heightMajor, heightMinor, weightUnit, weightMajor, weightMinor].join('|');
  const message = form.resultKey === resultKey ? form.message : '';

  function change(values: Partial<Draft>) {
    setDraft(current => ({ ...(current.owner === owner ? current : newDraft(owner)), ...values }));
  }
  const setAge = (value: string) => change({ age: value });
  const setGender = (value: Draft['gender']) => change({ gender: value });
  const setHeightMajor = (value: string) => change({ height: { ...height, major: value } });
  const setHeightMinor = (value: string) => change({ height: { ...height, minor: value } });
  const setWeightMajor = (value: string) => change({ weight: { ...weight, major: value } });
  const setWeightMinor = (value: string) => change({ weight: { ...weight, minor: value } });
  const setMessage = (value: string) => change({ message: value, resultKey });
  const setIsError = (value: boolean) => change({ isError: value });
  function setHeightUnit(unit: HeightUnit) {
    change({ heightUnit: unit, ...(form.height ? { height: splitMeasurement(measurementValue(height, heightUnit, 'height'), unit, 'height') } : {}) });
  }
  function setWeightUnit(unit: WeightUnit) {
    change({ weightUnit: unit, ...(form.weight ? { weight: splitMeasurement(measurementValue(weight, weightUnit, 'weight'), unit, 'weight') } : {}) });
  }

  function calculateBMR() {
    const a = Number(age);
    const firstHeight = Number(heightMajor);
    const secondHeight = Number(heightMinor || "0");
    const firstWeight = Number(weightMajor);
    const secondWeight = Number(weightMinor || "0");

    if (!age.trim() || !heightMajor.trim() || !weightMajor.trim() || !gender) {
      setIsError(true);
      setMessage("Please enter all details and select a gender.");
      return;
    }
    if (!Number.isFinite(a) || a < 18 || a > 120) {
      setIsError(true);
      setMessage("Enter an age between 18 and 120.");
      return;
    }
    if (!Number.isFinite(firstHeight) || !Number.isFinite(secondHeight) || firstHeight < 0 || secondHeight < 0) {
      setIsError(true);
      setMessage("Enter a valid height.");
      return;
    }
    const heightCm = heightUnit === "metric"
      ? firstHeight * 100 + secondHeight
      : firstHeight * 30.48 + secondHeight * 2.54;
    if (heightCm < 50 || heightCm > 300) {
      setIsError(true);
      setMessage("Height must be between 50 and 300 cm.");
      return;
    }
    if (!Number.isFinite(firstWeight) || !Number.isFinite(secondWeight) || firstWeight < 0 || secondWeight < 0) {
      setIsError(true);
      setMessage("Enter a valid weight.");
      return;
    }
    const weightKg = weightUnit === "metric"
      ? firstWeight
      : firstWeight * 6.35029318 + secondWeight * 0.45359237;
    if (weightKg < 10 || weightKg > 500) {
      setIsError(true);
      setMessage("Weight must be between 10 and 500 kg.");
      return;
    }

    const bmr = gender === "Male"
      ? 10 * weightKg + 6.25 * heightCm - 5 * a + 5
      : 10 * weightKg + 6.25 * heightCm - 5 * a - 161;
    setIsError(false);
    setMessage(`Your BMR is ${Math.round(bmr)} kcal per day.`);
  }

  function update(setter: (value: string) => void, value: string) {
    setter(value);
    setMessage("");
  }

  if (checking || !session) return <SessionStatus error={sessionError} onRetry={retrySession} />;

  return <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : Platform.OS === 'android' ? 'height' : undefined} keyboardVerticalOffset={88}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.page, width < 600 && styles.narrow]}>
      <Stack.Screen options={{ title: "BMR Calculator" }} />
      <View style={styles.heading}><IconBadge name="calculator-outline" /><View style={styles.shrink}>
        <Text style={[styles.title, width < 600 && styles.mobileTitle]} accessibilityRole="header">BMR Calculator</Text>
        <Text style={styles.body}>Estimate the energy your body uses at rest.</Text>
      </View></View>
      <View style={[styles.layout, wide && styles.columns]}>
        <View style={[styles.card, width < 600 && styles.cardNarrow, wide && styles.formColumn]}>
          <View style={styles.sectionHeading}><IconBadge name="body-outline" small /><Text style={styles.sectionTitle}>Your details</Text></View>
          <Text style={styles.body}>{profile.loading ? 'Loading saved Profile details...' : profile.error || 'Changes here will not update your Profile.'}</Text>
          <View style={styles.personalRow}>
            <View style={styles.ageField}><TextField label="Age" accessibilityLabel="Age in years" placeholder="Age in years" keyboardType="number-pad" value={age} onChangeText={value => update(setAge, value)} /></View>
            <View style={styles.genderField}><Text style={styles.label}>Gender: {gender || 'Not selected'}</Text>
              <View style={styles.choices}>{(['Male','Female'] as const).map(option => <Pressable key={option}
                accessibilityRole="button" accessibilityLabel={option} accessibilityState={{ selected: gender === option }}
                onFocus={() => setFocusedChoice(option)} onBlur={() => setFocusedChoice('')}
                style={[styles.choice, gender === option && styles.selected, focusedChoice === option && styles.focused]}
                onPress={() => { setGender(option); setMessage(''); }}><Text style={[styles.choiceText, gender === option && styles.selectedText]}>{gender === option ? '✓ ' : ''}{option}</Text>
              </Pressable>)}</View>
            </View>
          </View>
          <View style={styles.measurement}>
            <Text style={styles.label}>Height</Text>
            <View style={styles.choices}>{(['imperial','metric'] as HeightUnit[]).map(unit => {
              const label = unit === 'imperial' ? 'Feet & inches' : 'Metres & cm';
              return <Pressable key={unit} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: heightUnit === unit }}
                onFocus={() => setFocusedChoice(`height-${unit}`)} onBlur={() => setFocusedChoice('')}
                style={[styles.choice, heightUnit === unit && styles.selected, focusedChoice === `height-${unit}` && styles.focused]}
                onPress={() => { setHeightUnit(unit); setMessage(''); }}><Text style={[styles.choiceText, heightUnit === unit && styles.selectedText]}>{heightUnit === unit ? '✓ ' : ''}{label}</Text></Pressable>;
            })}</View>
            <View style={styles.fields}>
              <View style={styles.field}><TextField label={heightUnit === 'imperial' ? 'Feet' : 'Metres'} accessibilityLabel={heightUnit === 'imperial' ? 'Height in feet' : 'Height in metres'}
                placeholder={heightUnit === 'imperial' ? 'Feet' : 'Metres'} keyboardType="decimal-pad" value={heightMajor} onChangeText={value => update(setHeightMajor, value)} /></View>
              <View style={styles.field}><TextField label={heightUnit === 'imperial' ? 'Inches' : 'Centimetres'} accessibilityLabel={heightUnit === 'imperial' ? 'Additional height in inches' : 'Additional height in centimetres'}
                placeholder={heightUnit === 'imperial' ? 'Inches' : 'Centimetres'} keyboardType="decimal-pad" value={heightMinor} onChangeText={value => update(setHeightMinor, value)} /></View>
            </View>
          </View>
          <View style={styles.measurement}>
            <Text style={styles.label}>Weight</Text>
            <View style={styles.choices}>{(['imperial','metric'] as WeightUnit[]).map(unit => {
              const label = unit === 'imperial' ? 'Stone & pounds' : 'Kilograms';
              return <Pressable key={unit} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: weightUnit === unit }}
                onFocus={() => setFocusedChoice(`weight-${unit}`)} onBlur={() => setFocusedChoice('')}
                style={[styles.choice, weightUnit === unit && styles.selected, focusedChoice === `weight-${unit}` && styles.focused]}
                onPress={() => { setWeightUnit(unit); setMessage(''); }}><Text style={[styles.choiceText, weightUnit === unit && styles.selectedText]}>{weightUnit === unit ? '✓ ' : ''}{label}</Text></Pressable>;
            })}</View>
            <View style={styles.fields}>
              <View style={styles.field}><TextField label={weightUnit === 'imperial' ? 'Stone' : 'Kilograms'} accessibilityLabel={weightUnit === 'imperial' ? 'Weight in stone' : 'Weight in kilograms'}
                placeholder={weightUnit === 'imperial' ? 'Stone' : 'Kilograms'} keyboardType="decimal-pad" value={weightMajor} onChangeText={value => update(setWeightMajor, value)} /></View>
              {weightUnit === 'imperial' ? <View style={styles.field}><TextField label="Pounds" accessibilityLabel="Additional weight in pounds" placeholder="Pounds" keyboardType="decimal-pad" value={weightMinor} onChangeText={value => update(setWeightMinor, value)} /></View> : null}
            </View>
          </View>
          <Button title="Calculate BMR" icon="calculator-outline" onPress={calculateBMR} />
          {message && isError ? <View style={styles.errorBox}><Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>{message}</Text></View> : null}
        </View>
        <View style={[styles.aside, wide && styles.resultColumn]}>
          <View testID="bmr-result" style={styles.resultCard}>
            <IconBadge name="flame-outline" inverse />
            <Text style={styles.eyebrow}>{message && !isError ? 'YOUR ESTIMATED BMR' : 'YOUR RESTING ENERGY'}</Text>
            <Text accessibilityLiveRegion="polite" style={styles.result}>{message && !isError ? message : 'Your estimate starts here'}</Text>
            <Text style={styles.resultCaption}>{message && !isError ? 'Energy at rest, before daily activity or exercise.' : 'Enter your details and select Calculate BMR to see your estimate.'}</Text>
          </View>
          <View style={styles.card}><View style={styles.sectionHeading}><IconBadge name="information-circle-outline" small /><Text style={styles.sectionTitle}>What is BMR?</Text></View>
            <Text style={styles.body}>Basal metabolic rate is an estimate of the energy your body uses at rest for functions such as breathing and circulation.</Text>
            <Text style={styles.body}>It does not include daily activity or exercise.</Text>
          </View>
        </View>
      </View>
    </ScrollView>
  </KeyboardAvoidingView>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  page: { ...surfaces.page, maxWidth: 1200 },
  narrow: { padding: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.lg },
  heading: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
  title: { ...typography.title, color: colors.text },
  mobileTitle: { fontSize: 28, lineHeight: 36 },
  cardNarrow: { padding: spacing.lg },
  body: { ...typography.body, color: colors.muted },
  shrink: { flex: 1, minWidth: 0, gap: spacing.xs },
  layout: { gap: spacing.xl },
  columns: { flexDirection: 'row', alignItems: 'flex-start' },
  card: { ...surfaces.card, padding: spacing.xl },
  formColumn: { flex: 1.6 },
  resultColumn: { flex: 1 },
  sectionHeading: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  sectionTitle: { ...typography.section, color: colors.text, flexShrink: 1 },
  personalRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.lg },
  ageField: { flexGrow: 1, flexBasis: 110, minWidth: 0 },
  genderField: { flexGrow: 2, flexBasis: 230, minWidth: 0, gap: spacing.sm },
  label: { fontSize: 13, fontWeight: '600', color: colors.text },
  measurement: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: spacing.lg, gap: spacing.md },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  choice: { flex: 1, minHeight: 46, minWidth: 0, padding: spacing.sm, borderWidth: 2, borderColor: colors.border, borderRadius: radii.control,
    alignItems: 'center', justifyContent: 'center', backgroundColor: colors.inputSurface },
  selected: { backgroundColor: colors.primary, borderColor: colors.primary },
  focused: { borderColor: colors.text },
  choiceText: { color: colors.text, fontSize: 14, lineHeight: 20, fontWeight: '600', textAlign: 'center', flexShrink: 1 },
  selectedText: { color: colors.onDark },
  fields: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  field: { flexGrow: 1, flexShrink: 1, flexBasis: 100, minWidth: 0 },
  aside: { gap: spacing.xl, minWidth: 0 },
  resultCard: { ...surfaces.hero, padding: spacing.xl, gap: spacing.lg },
  eyebrow: { ...typography.eyebrow, color: colors.onDarkMuted },
  result: { fontSize: 28, lineHeight: 38, fontWeight: '700', color: colors.onDark },
  resultCaption: { ...typography.body, color: colors.onDarkMuted },
  errorBox: { padding: spacing.md, borderRadius: radii.control, backgroundColor: colors.errorSurface, borderWidth: 1, borderColor: colors.errorBorder },
  error: { ...typography.body, color: colors.error },
});
