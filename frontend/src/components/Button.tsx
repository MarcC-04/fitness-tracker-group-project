import { useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, radii } from '../constants/theme';

type Props = {
  title: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'quiet';
  accessibilityLabel?: string;
  icon?: keyof typeof Ionicons.glyphMap;
  tone?: 'default' | 'inverse';
  disabled?: boolean;
};

export default function Button({ title, onPress, variant = 'primary', disabled = false, accessibilityLabel, icon, tone = 'default' }: Props) {
  const inverse = tone === 'inverse';
  const foreground = inverse ? (variant === 'primary' ? colors.navy : colors.onDark) : (variant === 'primary' ? colors.primaryText : colors.primary);
  const isSecondary = variant === 'secondary';
  const isQuiet = variant === 'quiet';
  const [focused, setFocused] = useState(false);

  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={{ disabled }}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={({ pressed }) => [
        styles.base,
        isQuiet ? styles.quiet : isSecondary ? styles.secondary : styles.primary,
        inverse && (isQuiet ? styles.quietInverse : isSecondary ? styles.secondaryInverse : styles.primaryInverse),
        (pressed || disabled) && styles.dimmed,
        focused && (inverse ? styles.focusedInverse : styles.focused),
      ]}
    >
      {icon ? <Ionicons name={icon} size={18} color={foreground} accessible={false} /> : null}
      <Text style={[styles.text, { color: foreground }]}>{title}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    flexDirection: 'row',
    gap: 8,
    paddingVertical: 11,
    paddingHorizontal: 20,
    borderRadius: radii.control,
    minHeight: 44,
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: colors.primary,
    alignItems: 'center',
  },
  primary: { backgroundColor: colors.primary },
  secondary: { backgroundColor: colors.surfaceMuted, borderColor: colors.softBorder },
  quiet: { backgroundColor: 'transparent', borderColor: 'transparent', paddingHorizontal: 8, paddingVertical: 8 },
  primaryInverse: { backgroundColor: colors.accent, borderColor: colors.accent },
  secondaryInverse: { backgroundColor: 'transparent', borderColor: colors.onDarkBorder },
  quietInverse: { backgroundColor: 'transparent', borderColor: 'transparent' },
  focusedInverse: { borderColor: colors.onDark },
  dimmed: { opacity: 0.7 },
  focused: { borderColor: colors.text },
  text: { color: colors.primaryText, fontSize: 16, fontWeight: '600', textAlign: 'center', flexShrink: 1 },
});
