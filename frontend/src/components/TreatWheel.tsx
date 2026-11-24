import { Animated, StyleSheet, Text, View } from 'react-native';
import { Treat } from '../lib/treatRoulette';
import { colors } from '../constants/theme';

type Props = { options: readonly Treat[]; size: number; rotation: Animated.Value; selectedId?: string; highlight: Animated.Value };
const SHORT_NAMES: Record<string, string> = { coffee: 'Coffee', pudding: 'Pudding', 'ice-cream': 'Ice cream',
  chocolate: 'Chocolate', yoghurt: 'Yoghurt', save: 'Save' };

export default function TreatWheel({ options, size, rotation, selectedId, highlight }: Props) {
  const radius = size / 2, count = options.length, hub = Math.max(64, size * 0.22);
  const halfWidth = count > 2 ? radius * Math.tan(Math.PI / count) : 0;
  const labelWidth = size < 300 ? 64 : 82;
  function segment(color: string) {
    return count <= 2 ? <View style={{ width: size, height: count === 1 ? size : radius, backgroundColor: color }} /> :
      <View style={{ position: 'absolute', left: radius - halfWidth, top: 0, width: 0, height: 0,
        borderLeftWidth: halfWidth, borderRightWidth: halfWidth, borderTopWidth: radius,
        borderLeftColor: 'transparent', borderRightColor: 'transparent', borderTopColor: color }} />;
  }
  return <View testID="treat-wheel" accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    aria-hidden pointerEvents="none" style={[styles.frame, { width: size, height: size }]}>
    <View style={styles.pointer} />
    <View style={[styles.rim, { width: size + 14, height: size + 14, borderRadius: radius + 7 }]} />
    <Animated.View testID="treat-wheel-disk" style={[styles.disk, { width: size, height: size, borderRadius: radius,
      transform: [{ rotate: rotation.interpolate({ inputRange: [0, 360], outputRange: ['0deg', '360deg'] }) }] }]}>
      {options.map((option, index) => <View key={option.id} style={[styles.sector, { width: size, height: size,
        transform: [{ rotate: `${index * 360 / count}deg` }] }]}>
        {segment(option.color)}
        {selectedId === option.id ? <Animated.View testID={`wheel-winner-${option.id}`} style={[styles.sector,
          { opacity: highlight.interpolate({ inputRange: [0, 1], outputRange: [0, 0.2] }) }]}>{segment('#fff2bb')}</Animated.View> : null}
      </View>)}
      {options.map((option, index) => {
        const angle = index * 2 * Math.PI / count, winner = selectedId === option.id;
        return <Animated.View key={`label-${option.id}`} testID={`wheel-label-${option.id}`} style={[styles.label, winner && styles.winnerLabel,
          { width: labelWidth, left: radius + Math.sin(angle) * radius * 0.7 - labelWidth / 2,
            top: radius - Math.cos(angle) * radius * 0.7 - 18,
            // Keep short names upright as they travel around the wheel.
            transform: [{ rotate: rotation.interpolate({ inputRange: [0, 360], outputRange: ['0deg', '-360deg'] }) }] }]}>
          <Text allowFontScaling={false} style={[styles.labelText, size < 300 && styles.smallLabel, winner && styles.winnerText]}>
            {SHORT_NAMES[option.id] ?? option.name}</Text>
        </Animated.View>;
      })}
    </Animated.View>
    <View style={[styles.hub, { width: hub, height: hub, borderRadius: hub / 2 }]}>
      <Text allowFontScaling={false} style={styles.hubText}>A LITTLE</Text><Text allowFontScaling={false} style={styles.hubTitle}>JOY</Text></View>
  </View>;
}
const styles = StyleSheet.create({
  frame: { alignSelf: 'center', alignItems: 'center', justifyContent: 'center', marginTop: 24, marginBottom: 18 },
  rim: { position: 'absolute', backgroundColor: '#e6dcc1', borderWidth: 3, borderColor: '#d4ddce' },
  disk: { overflow: 'hidden', backgroundColor: colors.primary },
  sector: { position: 'absolute', left: 0, top: 0 },
  pointer: { position: 'absolute', top: -14, zIndex: 3, width: 0, height: 0, borderLeftWidth: 12,
    borderRightWidth: 12, borderTopWidth: 26, borderLeftColor: 'transparent', borderRightColor: 'transparent', borderTopColor: colors.text },
  label: { position: 'absolute', height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 3, borderWidth: 1, borderColor: 'transparent' },
  labelText: { color: colors.text, fontSize: 14, fontWeight: '700', textAlign: 'center' },
  smallLabel: { fontSize: 11 },
  winnerLabel: { backgroundColor: '#fff4cf', borderColor: '#e7d594' },
  winnerText: { color: colors.text },
  hub: { position: 'absolute', backgroundColor: '#fcfdfb', borderWidth: 5, borderColor: '#e6dcc1', alignItems: 'center', justifyContent: 'center' },
  hubText: { color: colors.muted, fontSize: 8, letterSpacing: 1, fontWeight: '700' },
  hubTitle: { color: colors.primary, fontSize: 20, fontWeight: '800' },
});
