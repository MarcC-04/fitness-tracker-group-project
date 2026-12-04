import { useState, type Ref } from 'react';
import { StyleSheet, Text, TextInput, TextInputProps, View } from 'react-native';
import { colors, radii, spacing } from '../constants/theme';

type Props = TextInputProps & {
  label: string;
  error?: string;
  inputRef?: Ref<TextInput>;
};

export default function TextField({ label, error, inputRef, style, onFocus, onBlur, ...inputProps }: Props) {
  const [focused, setFocused] = useState(false);

  return (
    <View style={styles.wrapper}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        ref={inputRef}
        accessibilityLabel={label}
        accessibilityHint={error}
        style={[
          styles.input,
          focused && styles.inputFocused,
          error ? styles.inputError : null,
          style,
        ]}
        placeholderTextColor={colors.muted}
        onFocus={(e) => {
          setFocused(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          onBlur?.(e);
        }}
        {...inputProps}
      />
      {error ? (
        <Text style={styles.error} accessibilityRole="alert" accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { gap: spacing.sm },
  label: { fontSize: 13, fontWeight: '600', color: colors.text },
  input: {
    borderWidth: 2,
    minHeight: 48,
    borderColor: colors.border,
    borderRadius: radii.control,
    padding: 12,
    fontSize: 16,
    backgroundColor: colors.inputSurface,
    color: colors.text,
  },
  inputFocused: { borderColor: colors.primary, borderWidth: 2 },
  inputError: { borderColor: colors.error },
  error: { fontSize: 13, color: colors.error },
});
