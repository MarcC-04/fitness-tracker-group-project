import { useState } from "react";
import { Stack } from "expo-router";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { colors } from "../constants/theme";

type HeightUnit = "imperial" | "metric";
type WeightUnit = "imperial" | "metric";

export default function BmrCalculator() {
  const [age, setAge] = useState("");
  const [gender, setGender] = useState<"Male" | "Female" | "">("");
  const [heightUnit, setHeightUnit] = useState<HeightUnit>("metric");
  const [heightMajor, setHeightMajor] = useState("");
  const [heightMinor, setHeightMinor] = useState("");
  const [weightUnit, setWeightUnit] = useState<WeightUnit>("metric");
  const [weightMajor, setWeightMajor] = useState("");
  const [weightMinor, setWeightMinor] = useState("");
  const [message, setMessage] = useState("");
  const [isError, setIsError] = useState(false);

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

  return (
    
    <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: "BMR Calculator" }} />
      <Text style={styles.title} accessibilityRole="header">
      BMR Calculator
    </Text>
      <View style={styles.container}>
        <Text style={styles.label}>Age</Text>
        <TextInput style={styles.input} placeholder="Age (18–120)" keyboardType="number-pad" value={age} onChangeText={(value) => update(setAge, value)} accessibilityLabel="Age in years" />

        <Text style={styles.label}>Gender: {gender || "Not selected"}</Text>
        <View style={styles.choiceRow}>
          {["Male", "Female"].map((option) => (
            <Pressable key={option} accessibilityRole="button" accessibilityState={{ selected: gender === option }} style={[styles.choiceButton, gender === option && styles.selectedButton]} onPress={() => { setGender(option as "Male" | "Female"); setMessage(""); }}>
              <Text style={[styles.choiceText, gender === option && styles.selectedText]}>{option}</Text>
            </Pressable>
          ))}
        </View>

        <Text style={styles.label}>Height</Text>
        <View style={styles.choiceRow}>
          {(["imperial", "metric"] as HeightUnit[]).map((unit) => (
            <Pressable key={unit} accessibilityRole="button" accessibilityState={{ selected: heightUnit === unit }} style={[styles.choiceButton, heightUnit === unit && styles.selectedButton]} onPress={() => { setHeightUnit(unit); setMessage(""); }}>
              <Text style={[styles.choiceText, heightUnit === unit && styles.selectedText]}>{unit === "imperial" ? "Feet & inches" : "Metres & cm"}</Text>
            </Pressable>
          ))}
        </View>
        <View style={styles.inputRow}>
          <TextInput style={[styles.input, styles.halfInput]} placeholder={heightUnit === "imperial" ? "Feet" : "Metres"} keyboardType="decimal-pad" value={heightMajor} onChangeText={(value) => update(setHeightMajor, value)} accessibilityLabel={heightUnit === "imperial" ? "Height in feet" : "Height in metres"} />
          <TextInput style={[styles.input, styles.halfInput]} placeholder={heightUnit === "imperial" ? "Inches" : "Centimetres"} keyboardType="decimal-pad" value={heightMinor} onChangeText={(value) => update(setHeightMinor, value)} accessibilityLabel={heightUnit === "imperial" ? "Additional height in inches" : "Additional height in centimetres"} />
        </View>

        <Text style={styles.label}>Weight</Text>
        <View style={styles.choiceRow}>
          {(["imperial", "metric"] as WeightUnit[]).map((unit) => (
            <Pressable key={unit} accessibilityRole="button" accessibilityState={{ selected: weightUnit === unit }} style={[styles.choiceButton, weightUnit === unit && styles.selectedButton]} onPress={() => { setWeightUnit(unit); setMessage(""); }}>
              <Text style={[styles.choiceText, weightUnit === unit && styles.selectedText]}>{unit === "imperial" ? "Stone & pounds" : "Kilograms"}</Text>
            </Pressable>
          ))}
        </View>
        <View style={styles.inputRow}>
          <TextInput style={[styles.input, styles.halfInput]} placeholder={weightUnit === "imperial" ? "Stone" : "Kilograms"} keyboardType="decimal-pad" value={weightMajor} onChangeText={(value) => update(setWeightMajor, value)} accessibilityLabel={weightUnit === "imperial" ? "Weight in stone" : "Weight in kilograms"} />
          {weightUnit === "imperial" && <TextInput style={[styles.input, styles.halfInput]} placeholder="Pounds" keyboardType="decimal-pad" value={weightMinor} onChangeText={(value) => update(setWeightMinor, value)} accessibilityLabel="Additional weight in pounds" />}
        </View>

        <Pressable accessibilityRole="button" style={styles.calculateButton} onPress={calculateBMR}>
          <Text style={styles.calculateText}>Calculate BMR</Text>
        </Pressable>
        {!!message && <Text accessibilityLiveRegion="polite" style={[styles.result, isError && styles.error]}>{message}</Text>}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flexGrow: 1, justifyContent: "center", paddingVertical: 24 },
  container: { width: "92%", maxWidth: 720, alignSelf: "center", padding: 24, backgroundColor: "#eaf0e9", borderRadius: 20, borderWidth: 1, borderColor: "#dae4d8", gap: 8 },
  label: { fontSize: 14, fontWeight: "700", color: "#233629", marginTop: 6, marginBottom: 7 },
  input: { minWidth: 0, borderWidth: 1, borderColor: "#dce3db", borderRadius: 10, paddingHorizontal: 14, paddingVertical: 12, marginBottom: 10, backgroundColor: "#fff", color: "#233629", fontSize: 15 },
  inputRow: { flexDirection: "row", gap: 10 },
  halfInput: { flex: 1 },
  choiceRow: { flexDirection: "row", gap: 10, marginBottom: 8 },
  choiceButton: { flex: 1, minHeight: 46, borderWidth: 1, borderColor: "#dce3db", borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: "#fff", paddingHorizontal: 8 },
  selectedButton: { backgroundColor: colors.primary, borderColor: colors.primary },
  choiceText: { fontWeight: "600", color: "#233629", textAlign: "center", fontSize: 14 },
  selectedText: { color: "#fff" },
  calculateButton: { minHeight: 52, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: colors.primary, marginTop: 8 },
  calculateText: { fontWeight: "700", color: "#fff", fontSize: 16 },
  result: { marginTop: 8, padding: 14, borderRadius: 12, backgroundColor: "#fff", color: colors.primary, fontSize: 16, fontWeight: "700", textAlign: "center" },
  error: { backgroundColor: "#fff0f0", color: "#a21d1d" },
  title: {
  fontSize: 28,
  fontWeight: "700",
  color: "#000",
  textAlign: "center",
  marginBottom: 16,
},
});