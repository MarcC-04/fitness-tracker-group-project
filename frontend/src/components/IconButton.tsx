import { useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, radii } from '../constants/theme';

type Props = {
  title: string;
  accessibilityLabel?: string;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  onPress: () => void;
  disabled?: boolean;
  variant?: 'secondary' | 'quiet';
};

export default function IconButton({ title, accessibilityLabel, icon, onPress, disabled = false, variant = 'quiet' }: Props) {
  const [focused, setFocused] = useState(false);
  return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? title}
    accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
    onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
    style={({ pressed }) => [styles.button, variant === 'secondary' && styles.secondary,
      (pressed || focused) && styles.active, focused && styles.focused, disabled && styles.disabled]}>
    <Ionicons name={icon} size={20} color={colors.primary} />
  </Pressable>;
}

const styles = StyleSheet.create({
  button: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center',
    borderRadius: radii.control, borderWidth: 2, borderColor: 'transparent' },
  secondary: { backgroundColor: colors.surfaceMuted, borderColor: colors.softBorder },
  active: { backgroundColor: colors.surfaceMuted },
  focused: { borderColor: colors.primary },
  disabled: { opacity: 0.45 },
});
