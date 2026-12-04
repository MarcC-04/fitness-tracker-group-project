import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { colors } from '../constants/theme';
import { ActivityWeek, chartScale, completionDate, lineGeometry, shortDate, StrengthPoint, weightLabel } from '../lib/workoutProgress';
import { localToday, shiftDate } from '../lib/budget';

export function WeeklyActivityChart({ weeks, width, fontScale }: {
  weeks: ActivityWeek[]; width: number; fontScale: number;
}) {
  const ticks = chartScale(Math.max(0, ...weeks.map(week => week.count)), true);
  const maximum = ticks[0];
  return <View style={styles.strengthRow}><View style={{ width: 28, height: 228 }} accessible={false}>
    {ticks.map((value, index) => <Text key={index} style={[styles.axisLabel, { top: 20 + index * 40 }]}>{value}</Text>)}
  </View><ScrollView horizontal showsHorizontalScrollIndicator
    style={styles.scroll} accessibilityLabel="Weekly completed workout counts">
    <View style={[styles.weekPlot, { width: Math.max(width - 28, 256 * fontScale) }]} testID="weekly-chart">
      <View style={styles.weekGrid} pointerEvents="none" accessible={false}>
        {[0, 1, 2, 3, 4].map(value => <View key={value} style={[styles.gridLine, { top: value * 40 }]} />)}
      </View>
      {weeks.map(week => <View key={week.start} style={styles.weekColumn} accessible
        accessibilityLabel={shortDate(week.start) + ' to ' + completionDate(shiftDate(week.start, 6)! + 'T12:00:00') +
          ': ' + week.count + ' completed workouts' + (week.current ? ', current week' : '')}>
        <Text style={[styles.barValue, week.current && styles.currentText]}>{week.count}</Text>
        <View style={styles.barTrack}>
          <View testID={'activity-bar-' + week.start} style={[styles.bar, {
            height: Math.max(2, week.count / maximum * 160),
            backgroundColor: week.current ? colors.primary : week.count ? colors.accent : colors.border,
          }]} />
        </View>
        <Text style={[styles.weekLabel, week.current && styles.currentText]}>{shortDate(week.start).replace(' ', '\n')}</Text>
        <View style={[styles.weekDot, { opacity: week.current ? 1 : 0 }]} />
      </View>)}
    </View>
  </ScrollView></View>;
}

export function StrengthChart({ points, selectedId, onSelect, width, fontScale, disabled }: {
  points: StrengthPoint[]; selectedId?: string; onSelect: (point: StrengthPoint) => void;
  width: number; fontScale: number; disabled: boolean;
}) {
  const axisWidth = 44;
  const plotWidth = Math.max(width - axisWidth, points.length * 64 * fontScale, 160);
  const coordinates = lineGeometry(points, plotWidth);
  const ticks = chartScale(Math.max(0, ...points.map(point => point.max_weight)));
  return <View style={styles.strengthRow} testID="strength-chart">
    <View style={{ width: axisWidth, height: 228 }} accessible={false}>
      {ticks.map((value, index) => <Text key={index} style={[styles.axisLabel, { top: 12 + index * 40 }]}>{value}</Text>)}
    </View>
    <ScrollView horizontal showsHorizontalScrollIndicator style={styles.scroll}
      accessibilityLabel="Maximum performed weight in kilograms, oldest to newest completed session">
      <View style={{ width: plotWidth, height: 228 }}>
        {ticks.map((value, index) => <View key={index} style={[styles.gridLine, { top: 20 + index * 40 }]}
          pointerEvents="none" accessible={false} />)}
        {coordinates.slice(1).map((point, index) => {
          const previous = coordinates[index];
          const length = Math.hypot(point.x - previous.x, point.y - previous.y);
          return <View key={'line-' + index} pointerEvents="none" accessible={false} style={[styles.segment, {
            width: length, left: (point.x + previous.x - length) / 2,
            top: (point.y + previous.y) / 2 - 1,
            transform: [{ rotate: Math.atan2(point.y - previous.y, point.x - previous.x) + 'rad' }],
          }]} />;
        })}
        {points.map((point, index) => <View key={point.workout_id}>
          <Pressable onPress={() => onSelect(point)} disabled={disabled} accessibilityRole="button"
            accessibilityLabel={completionDate(point.completed_at) + ': ' + weightLabel(point.max_weight)}
            accessibilityState={{ selected: selectedId === point.workout_id, disabled }}
            style={[styles.pointTarget, { left: coordinates[index].x - 22, top: coordinates[index].y - 22 }]}>
            <View style={[styles.point, selectedId === point.workout_id && styles.pointSelected]} />
          </Pressable>
          <Text style={[styles.pointDate, { left: coordinates[index].x - 30 }]}>
            {shortDate(localToday(new Date(point.completed_at))).replace(' ', '\n')}
          </Text>
        </View>)}
      </View>
    </ScrollView>
  </View>;
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 0, flexShrink: 1, minWidth: 0, maxWidth: '100%' },
  weekPlot: { flexDirection: 'row', paddingTop: 2, paddingBottom: 8 },
  weekGrid: { position: 'absolute', left: 0, right: 0, top: 26, height: 160 },
  gridLine: { position: 'absolute', left: 0, right: 0, height: 1, backgroundColor: colors.border },
  weekColumn: { flex: 1, minWidth: 0, alignItems: 'center' },
  barValue: { height: 24, color: colors.muted, fontSize: 12, fontWeight: '700' },
  barTrack: { height: 160, width: '100%', alignItems: 'center', justifyContent: 'flex-end' },
  bar: { width: '52%', maxWidth: 36, borderTopLeftRadius: 6, borderTopRightRadius: 6 },
  weekLabel: { marginTop: 10, fontSize: 11, lineHeight: 16, color: colors.muted, textAlign: 'center' },
  currentText: { color: colors.primary, fontWeight: '700' },
  weekDot: { backgroundColor: colors.primary, height: 4, width: 4, borderRadius: 2, marginTop: 5 },
  strengthRow: { flexDirection: 'row', minWidth: 0 },
  axisLabel: { position: 'absolute', left: 0, fontSize: 11, color: colors.muted },
  segment: { position: 'absolute', height: 2, backgroundColor: colors.primary },
  pointTarget: { position: 'absolute', width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  point: { width: 9, height: 9, borderRadius: 5, backgroundColor: colors.primary, borderWidth: 2, borderColor: colors.surface },
  pointSelected: { width: 13, height: 13, borderRadius: 7, backgroundColor: colors.surface, borderColor: colors.primary, borderWidth: 3 },
  pointDate: { position: 'absolute', top: 194, width: 60, textAlign: 'center', fontSize: 11, lineHeight: 15, color: colors.muted },
});
