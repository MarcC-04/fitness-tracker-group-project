import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useRouter } from 'expo-router';
import Button from '../components/Button';
import BudgetOverview from '../components/BudgetOverview';
import IconBadge from '../components/IconBadge';
import SessionStatus from '../components/SessionStatus';
import SavingsDiscoveryFrame from '../components/SavingsDiscoveryFrame';
import { colors, radii, spacing, surfaces, typography } from '../constants/theme';
import { useAuthenticatedSession } from '../hooks/useAuthenticatedSession';
import { useDashboardData } from '../hooks/useDashboardData';
import { displayDate, shiftDate } from '../lib/budget';
import { workoutDate, workoutOverview } from '../lib/dashboard';

const streakOrange = '#EA580C';

export default function DashboardScreen() {
  const router = useRouter();
  const [focusedWorkout, setFocusedWorkout] = useState('');
  const { session, checking, sessionError, retrySession, logoutError, loggingOut, handleLogout } = useAuthenticatedSession();
  const { profile, budget, streak, workouts, week } = useDashboardData(session, retrySession);
  const { width, fontScale } = useWindowDimensions();
  const wide = width >= 900 && fontScale < 1.4;
  const sidebar = width >= 1200 && fontScale < 1.4;
  const activity = workoutOverview(workouts.workouts, week);
  const openWorkout = (workoutId: string) => router.push({ pathname: '/workouts', params: { workoutId } });

  if (checking || !session) return <SessionStatus error={sessionError} onRetry={retrySession} />;

  const profileNeedsAttention = profile.loading || !!profile.error || !profile.data?.goal || !profile.data?.level;
  const profilePanel = <View testID="dashboard-profile" style={[styles.card, sidebar && !profileNeedsAttention && styles.profileSidebar, profileNeedsAttention && styles.profilePrompt]}>
    <View style={styles.sectionHeading}>
      <IconBadge name="person-outline" />
      <Text accessibilityRole="header" style={[styles.cardTitle, styles.headingCopy]}>{profileNeedsAttention ? 'Complete your fitness profile' : 'Goals & profile'}</Text>
    </View>
    {profile.loading ? <Loading label="Loading your profile..." /> : profile.error ?
      <Recovery message={profile.error} label="Retry loading profile" onRetry={profile.reload} disabled={loggingOut} /> : <View style={styles.profileDetails}>
        <View style={styles.headingCopy}>
          <Text style={styles.hint}>Fitness goal</Text>
          <Text style={styles.goal}>{profile.data?.goal || 'Choose your fitness goal'}</Text>
        </View>
        <Text style={styles.body}>{profile.data?.level ? `${profile.data.level} fitness level` : 'Add your fitness level in Profile.'}</Text>
      </View>}
    <Text style={styles.hint}>{session.user.email}</Text>
    <Button title="Profile" icon="person-outline" variant="secondary" onPress={() => router.push('/profile')} disabled={loggingOut} />
  </View>;

  return (
    <SavingsDiscoveryFrame disabled={loggingOut}>
    <ScrollView contentContainerStyle={[styles.container, !wide && styles.containerNarrow]}>
      <View testID="dashboard-welcome" style={[styles.hero, wide && styles.heroWide]}>
        <View style={styles.heroCopy}>
          <Text style={styles.eyebrow}>YOUR WEEK, AT A GLANCE</Text>
          <Text accessibilityRole="header" style={[styles.title, !wide && styles.titleNarrow]}>
            {profile.data?.displayName ? `Welcome back, ${profile.data.displayName}.` : 'Welcome back.'}
          </Text>
        </View>
        <View style={styles.heroDate}>
          <IconBadge name="calendar-outline" inverse small />
          <Text style={styles.dateText}>{displayDate(week)} – {displayDate(shiftDate(week, 6)!)}</Text>
        </View>
      </View>

      <View testID="dashboard-food-streak" style={styles.streakSummary}>
        <View style={styles.streakHeading}>
          <IconBadge name="flame" color={streakOrange} small />
          <View style={styles.headingCopy}>
            <Text accessibilityRole="header" style={styles.streakTitle}>Food logging streak</Text>
            {streak.loading ? <Text style={styles.hint} accessibilityLiveRegion="polite" accessibilityState={{ busy: true }}>Loading your food logging streak...</Text> : null}
            {streak.error ? <Text style={styles.error} accessibilityRole="alert">{streak.error}</Text> : null}
            {!streak.loading && !streak.error && streak.data ? <Text accessibilityLiveRegion="polite" style={styles.hint}>
              {streak.data.loggedToday ? 'You logged food today. Keep it going tomorrow!' :
                streak.data.currentStreak > 0 ? 'Log food today to keep your streak going.' :
                'Log food today to start a streak.'}
            </Text> : null}
          </View>
        </View>
        {!streak.loading && !streak.error && streak.data ? <View style={styles.streakMetrics}>
          <StreakMetric label="Current streak" days={streak.data.currentStreak} accent />
          <StreakMetric label="Personal best" days={streak.data.longestStreak} />
        </View> : null}
        {streak.error ? <Button title="Retry loading streak" variant="secondary" onPress={streak.reload} disabled={loggingOut} /> : null}
        <Button title="Log food" icon="restaurant-outline" variant="quiet" onPress={() => router.push('/food-log')} disabled={loggingOut} />
      </View>

      {profileNeedsAttention ? profilePanel : null}

      <View style={[styles.overview, sidebar && styles.overviewWide]} testID={wide ? 'dashboard-wide' : 'dashboard-stacked'}>
        <View style={[styles.mainCards, wide && styles.gridWide]}>
          <View style={[styles.card, wide && styles.column]}>
            <View style={styles.sectionHeading}>
              <IconBadge name="wallet-outline" />
              <Text accessibilityRole="header" style={[styles.cardTitle, styles.headingCopy]}>Food budget</Text>
            </View>
            {budget.loading ? <Loading label="Loading your weekly budget..." /> : budget.error ?
              <Recovery message={budget.error} label="Retry loading budget" onRetry={budget.reload} disabled={loggingOut} /> :
              budget.data ? <BudgetOverview summary={budget.data} compact /> : null}
            <View style={styles.cardFooter}>
              <Button title="Food Budget" icon="wallet-outline" onPress={() => router.push('/budget')} disabled={loggingOut} />
              <Button title="Spin Your Savings" icon="gift-outline" variant="secondary" onPress={() => router.push('/treat-roulette')} disabled={loggingOut} />
            </View>
          </View>

          <View style={[styles.card, wide && styles.column]}>
            <View style={styles.sectionHeading}>
              <IconBadge name="barbell-outline" />
              <Text accessibilityRole="header" style={[styles.cardTitle, styles.headingCopy]}>Workout activity</Text>
            </View>
            {workouts.loading ? <Loading label="Loading your workouts..." /> : workouts.error ?
              <Recovery message={workouts.error} label="Retry loading workouts" onRetry={workouts.reload} disabled={loggingOut} /> :
              workouts.loaded ? <>
                <View style={styles.workoutMetric}>
                  <Text style={styles.metricValue}>{activity.limited ? `${activity.completedThisWeek}+` : activity.completedThisWeek}</Text>
                  <View style={styles.headingCopy}>
                    <Text style={styles.metricLabel}>Completed this week</Text>
                    {activity.limited ? <Text style={styles.hint}>At least this many in your recent history.</Text> : null}
                  </View>
                </View>
                {activity.latestCompleted ? <Pressable accessibilityRole="button" accessibilityLabel="View latest completed workout"
                  disabled={loggingOut} accessibilityState={{ disabled: loggingOut }}
                  onFocus={() => setFocusedWorkout('latest')} onBlur={() => setFocusedWorkout('')}
                  onPress={() => openWorkout(activity.latestCompleted!.id)}
                  style={({ pressed }) => [styles.latest, pressed && styles.pressed, focusedWorkout === 'latest' && styles.focused]}>
                  <Text style={styles.hint}>Latest completion in recent history</Text>
                  <Text style={styles.latestDate}>{workoutDate(activity.latestCompleted.completed_at!)}</Text>
                  <Text style={styles.inlineLink}>View completed workout →</Text>
                </Pressable> : <View style={styles.latest}>
                  <Text style={styles.latestDate}>{workouts.workouts.length ? 'Your next finish starts here.' : 'Your first workout is waiting.'}</Text>
                  <Text style={styles.body}>No completed workouts in your recent history. Log a session at your own pace.</Text>
                </View>}
                {activity.ongoing ? <Text style={styles.body}>In progress · Started {workoutDate(activity.ongoing.started_at)}</Text> : null}
              </> : null}
            <View style={styles.cardFooter}>
              {workouts.loaded && !workouts.loading && !workouts.error ? <Button title={activity.ongoing ? 'Resume workout' : 'Open workouts'} icon="play-outline"
                onPress={() => activity.ongoing ? openWorkout(activity.ongoing.id) : router.push('/workouts')}
                disabled={loggingOut} /> : null}
              <Button title="Workout Progress" variant="quiet" onPress={() => router.push('/workout-progress')} disabled={loggingOut} />
            </View>
          </View>
        </View>
        {!profileNeedsAttention ? profilePanel : null}
      </View>

      {workouts.loaded && !workouts.loading && !workouts.error && activity.recent.length ? <View style={styles.activitySection}>
        <View style={styles.weekHeading}>
          <Text accessibilityRole="header" style={styles.sectionTitle}>Recent sessions</Text>
          <Text style={styles.hint}>Based on your latest 50 sessions</Text>
        </View>
        <View style={[styles.recentGrid, wide && styles.gridWide]}>
          {activity.recent.map(item => <Pressable key={item.id} accessibilityRole="button"
            accessibilityLabel={`${item.completed_at ? 'View completed' : 'Resume'} workout started ${workoutDate(item.started_at)}`}
            disabled={loggingOut} accessibilityState={{ disabled: loggingOut }} onPress={() => openWorkout(item.id)}
            onFocus={() => setFocusedWorkout(item.id)} onBlur={() => setFocusedWorkout('')}
            style={({ pressed }) => [styles.recentCard, wide && styles.column, pressed && styles.pressed, focusedWorkout === item.id && styles.focused]}>
            <View style={styles.recentTop}>
              <Text style={[styles.status, !item.completed_at && styles.statusOngoing]}>{item.completed_at ? 'COMPLETED' : 'IN PROGRESS'}</Text>
              <Text style={styles.arrow} accessible={false}>↗</Text>
            </View>
            <Text style={styles.recentDate}>{workoutDate(item.started_at)}</Text>
            <Text style={styles.hint}>{item.completed_at ? 'View session details' : 'Pick up where you left off'}</Text>
          </Pressable>)}
        </View>
      </View> : null}
      {activity.limited && workouts.loaded && !workouts.loading && !workouts.error ?
        <Text style={styles.hint}>Workout history shows up to 50 recent sessions. Older completions and ongoing workouts may be outside this overview.</Text> : null}
      <View style={styles.footer}>
        <Button title={loggingOut ? 'Logging out...' : 'Log out'} variant="quiet" onPress={handleLogout} disabled={loggingOut} />
      </View>
      {logoutError ? <Text style={styles.error} accessibilityRole="alert">{logoutError}</Text> : null}
    </ScrollView>
    </SavingsDiscoveryFrame>
  );
}

function StreakMetric({ label, days, accent = false }: { label: string; days: number; accent?: boolean }) {
  return <View style={styles.streakMetric}>
    <Text style={styles.streakLabel}>{label}</Text>
    <Text style={[styles.streakValue, accent && styles.streakValueAccent]}>{`${days} ${days === 1 ? 'day' : 'days'}`}</Text>
  </View>;
}

function Loading({ label }: { label: string }) {
  return <View style={styles.feedback} accessibilityLiveRegion="polite" accessibilityState={{ busy: true }}>
    <Text style={styles.body}>{label}</Text>
    <View style={styles.skeleton} /><View style={[styles.skeleton, styles.skeletonShort]} />
  </View>;
}
function Recovery({ message, label, onRetry, disabled }: { message: string; label: string; onRetry: () => void; disabled: boolean }) {
  return <View style={styles.feedback}>
    <Text style={styles.error} accessibilityRole="alert">{message}</Text>
    <Button title={label} variant="secondary" onPress={onRetry} disabled={disabled} />
  </View>;
}
const styles = StyleSheet.create({
  container: { ...surfaces.page },
  containerNarrow: { padding: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.lg },
  hero: { ...surfaces.hero, paddingVertical: spacing.xl },
  heroWide: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  heroCopy: { flexShrink: 1, gap: spacing.sm, minWidth: 0 },
  eyebrow: { ...typography.eyebrow, color: colors.onDarkMuted },
  title: { ...typography.title, color: colors.onDark },
  titleNarrow: { fontSize: 27, lineHeight: 35 },
  heroDate: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, flexShrink: 1 },
  dateText: { ...typography.body, color: colors.onDarkMuted, flexShrink: 1 },
  overview: { gap: spacing.xl },
  overviewWide: { flexDirection: 'row', alignItems: 'flex-start' },
  mainCards: { flex: 1, gap: spacing.xl, minWidth: 0 },
  gridWide: { flexDirection: 'row' },
  column: { flex: 1 },
  card: { ...surfaces.card },
  profileSidebar: { width: 280 },
  profilePrompt: { backgroundColor: colors.surfaceMuted, borderColor: colors.softBorder },
  profileDetails: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: spacing.lg, gap: spacing.sm },
  goal: { fontSize: 22, lineHeight: 30, color: colors.text, fontWeight: '700' },
  sectionHeading: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  headingCopy: { flex: 1, minWidth: 0, gap: spacing.xs },
  cardTitle: { ...typography.section, color: colors.text },
  sectionTitle: { ...typography.section, color: colors.text },
  body: { ...typography.body, color: colors.muted },
  hint: { ...typography.caption, color: colors.muted },
  cardFooter: { gap: spacing.xs, marginTop: 'auto', paddingTop: spacing.lg },
  streakSummary: { ...surfaces.card, padding: spacing.lg, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.lg },
  streakHeading: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, flexGrow: 1, flexShrink: 1, flexBasis: 320, minWidth: 0, maxWidth: '100%' },
  streakTitle: { fontSize: 16, lineHeight: 24, fontWeight: '700', color: colors.text },
  streakMetrics: { flexDirection: 'row', gap: spacing.xl, flexShrink: 1 },
  streakMetric: { minWidth: 0, flexShrink: 1, gap: spacing.xs },
  streakLabel: { ...typography.caption, color: colors.text },
  streakValue: { fontSize: 20, lineHeight: 26, fontWeight: '700', color: colors.navySurface, fontVariant: ['tabular-nums'] },
  streakValueAccent: { color: streakOrange },
  workoutMetric: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
  metricValue: { color: colors.navySurface, fontSize: 58, lineHeight: 70, fontWeight: '700', fontVariant: ['tabular-nums'], flexShrink: 1 },
  metricLabel: { ...typography.body, color: colors.text, fontWeight: '600' },
  latest: { padding: spacing.lg, gap: spacing.sm, backgroundColor: colors.surfaceMuted, borderRadius: radii.control, borderWidth: 1, borderColor: 'transparent' },
  latestDate: { fontSize: 16, lineHeight: 24, fontWeight: '700', color: colors.text },
  inlineLink: { fontSize: 13, lineHeight: 20, fontWeight: '700', color: colors.primary },
  activitySection: { gap: spacing.lg },
  weekHeading: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm },
  recentGrid: { gap: spacing.lg },
  recentCard: { ...surfaces.card, padding: 20, gap: spacing.sm },
  recentTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm },
  status: { fontSize: 10, lineHeight: 16, fontWeight: '700', color: colors.success, backgroundColor: colors.successSurface, borderRadius: radii.pill, paddingVertical: 4, paddingHorizontal: 10, flexShrink: 1 },
  statusOngoing: { color: colors.primary, backgroundColor: colors.surfaceMuted },
  arrow: { fontSize: 22, color: colors.navySurface },
  recentDate: { fontSize: 16, lineHeight: 24, fontWeight: '700', color: colors.text },
  pressed: { opacity: 0.7 },
  focused: { borderColor: colors.primary },
  feedback: { gap: spacing.md, paddingVertical: spacing.lg },
  skeleton: { height: 18, borderRadius: 6, backgroundColor: colors.surfaceMuted },
  skeletonShort: { width: '60%' },
  footer: { alignItems: 'flex-start', borderTopWidth: 1, borderColor: colors.border, paddingTop: spacing.md },
  error: { ...typography.body, color: colors.error },
});
