import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, View } from 'react-native';
import { colors, radii } from '../constants/theme';

type Props = { name: keyof typeof Ionicons.glyphMap; inverse?: boolean; small?: boolean; color?: string };

export default function IconBadge({ name, inverse = false, small = false, color }: Props) {
  return <View accessible={false} importantForAccessibility="no-hide-descendants"
    style={[styles.badge, inverse && styles.inverse, small && styles.small]}>
    <Ionicons name={name} size={small ? 20 : 24} color={color ?? (inverse ? colors.onDark : colors.primary)} />
  </View>;
}
const styles = StyleSheet.create({
  badge: { width: 48, height: 48, borderRadius: radii.control, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceMuted },
  inverse: { backgroundColor: colors.onDarkBadge },
  small: { width: 38, height: 38 },
});
