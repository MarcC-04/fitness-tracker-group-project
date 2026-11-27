import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import Button from '../components/Button';
import BudgetOverview from '../components/BudgetOverview';
import SessionStatus from '../components/SessionStatus';
import { colors } from '../constants/theme';
import { useAuthenticatedSession } from '../hooks/useAuthenticatedSession';
import { useDashboardData } from '../hooks/useDashboardData';
import { displayDate, shiftDate } from '../lib/budget';
import { workoutDate, workoutOverview } from '../lib/dashboard';

export default function DashboardScreen() {
  const router = useRouter();
  const { session, checking, sessionError, retrySession, logoutError, loggingOut, handleLogout } = useAuthenticatedSession();
  const { profile, budget, workouts, week } = useDashboardData(session, retrySession);
  const { width, fontScale } = useWindowDimensions();
  const wide = width >= 900 && fontScale < 1.4;
  const activity = workoutOverview(workouts.workouts, week);
  const openWorkout = (workoutId: string) => router.push({ pathname: '/workouts', params: { workoutId } });

  if (checking || !session) return <SessionStatus error={sessionError} onRetry={retrySession} />;

  return (
    <ScrollView contentContainerStyle={[styles.container, !wide && styles.containerNarrow]}>
      <View style={styles.topbar}>
        <View style={styles.brand}>
          <View style={styles.brandMark}><SymbolView name={{ ios: 'chart.line.uptrend.xyaxis', android: 'trending_up', web: 'trending_up' }} size={23} tintColor={colors.primaryText} /></View>
          <Text style={styles.brandName}>GetFitGetRich</Text>
        </View>
        <Text style={styles.kicker}>TRAIN WELL. SPEND SMART.</Text>
      </View>

      <View style={[styles.welcome, wide && styles.welcomeWide]}>
        <View style={styles.welcomeCopy}>
          <Text style={styles.eyebrow}>Your dashboard</Text>
          <Text accessibilityRole="header" style={[styles.title, !wide && styles.titleNarrow]}>
            {profile.data?.displayName ? `Welcome back, ${profile.data.displayName}.` : 'Welcome back.'}
          </Text>
          <Text style={styles.subtitle}>Your fitness and food spending, together. Make this week count.</Text>
          <Text style={styles.account} numberOfLines={2} ellipsizeMode="middle">Logged in as {session.user.email}</Text>
        </View>
        <View style={[styles.profilePanel, wide && styles.profilePanelWide]}>
          <View style={styles.sectionHeading}>
            <SectionIcon kind="profile" />
            <Text style={styles.cardTitle}>Your focus</Text>
          </View>
          {profile.loading ? <Loading label="Loading your profile..." /> : profile.error ?
            <Recovery message={profile.error} label="Retry loading profile" onRetry={profile.reload} disabled={loggingOut} /> :
            <>
              <Text style={styles.goal}>{profile.data?.goal || 'Choose your fitness goal'}</Text>
              <Text style={styles.body}>{profile.data?.level ? `${profile.data.level} fitness level` : 'Add your fitness level in Profile.'}</Text>
              {!profile.data?.goal ? <Text style={styles.hint}>A little direction makes it easier to get started.</Text> : null}
            </>}
          <Button title="Profile" variant="secondary" onPress={() => router.push('/profile')} disabled={loggingOut} />
        </View>
      </View>

      <View style={styles.weekHeading}>
        <View style={styles.welcomeCopy}>
          <Text accessibilityRole="header" style={styles.sectionTitle}>This week at a glance</Text>
          <Text style={styles.body}>{displayDate(week)} – {displayDate(shiftDate(week, 6)!)}</Text>
        </View>
        <Text style={styles.weekBadge}>MON – SUN</Text>
      </View>

      <View style={[styles.grid, wide && styles.gridWide]} testID={wide ? 'dashboard-wide' : 'dashboard-stacked'}>
        <View style={[styles.card, wide && styles.column]}>
          <View style={styles.sectionHeading}>
            <SectionIcon kind="budget" />
            <View style={styles.headingCopy}>
              <Text accessibilityRole="header" style={styles.cardTitle}>Weekly food budget</Text>
              <Text style={styles.hint}>A clear view of what you actually spend.</Text>
            </View>
          </View>
          {budget.loading ? <Loading label="Loading your weekly budget..." /> : budget.error ?
            <Recovery message={budget.error} label="Retry loading budget" onRetry={budget.reload} disabled={loggingOut} /> :
            budget.data ? <BudgetOverview summary={budget.data} compact /> : null}
          <View style={styles.cardFooter}>
            <Text style={styles.hint}>Plan your target, manage food purchases and log what you eat.</Text>
            <Button title="Food Budget" variant="secondary" onPress={() => router.push('/budget')} disabled={loggingOut} />
            <Button title="Food Log" variant="secondary" onPress={() => router.push('/food-log')} disabled={loggingOut} />
          </View>
        </View>

        <View style={[styles.card, wide && styles.column]}>
          <View style={styles.sectionHeading}>
            <SectionIcon kind="workout" />
            <View style={styles.headingCopy}>
              <Text accessibilityRole="header" style={styles.cardTitle}>Workout activity</Text>
              <Text style={styles.hint}>Keep showing up for your goals.</Text>
            </View>
          </View>
          {workouts.loading ? <Loading label="Loading your workouts..." /> : workouts.error ?
            <Recovery message={workouts.error} label="Retry loading workouts" onRetry={workouts.reload} disabled={loggingOut} /> :
            workouts.loaded ? <>
              <View style={styles.workoutMetric}>
                <Text style={styles.metricValue}>{activity.limited ? `${activity.completedThisWeek}+` : activity.completedThisWeek}</Text>
                <View style={styles.headingCopy}>
                  <Text style={styles.metricLabel}>Completed this week</Text>
                  <Text style={styles.hint}>{activity.limited ? 'At least this many in your recent history.' : 'Every completed session is a step forward.'}</Text>
                </View>
              </View>
              {activity.latestCompleted ? <Pressable accessibilityRole="button" accessibilityLabel="View latest completed workout"
                disabled={loggingOut} accessibilityState={{ disabled: loggingOut }}
                onPress={() => openWorkout(activity.latestCompleted!.id)}
                style={({ pressed }) => [styles.latest, pressed && styles.pressed]}>
                <Text style={styles.latestLabel}>Latest completion in recent history</Text>
                <Text style={styles.latestDate}>{workoutDate(activity.latestCompleted.completed_at!)}</Text>
                <Text style={styles.inlineLink}>View completed workout →</Text>
              </Pressable> : <View style={styles.latest}>
                <Text style={styles.latestDate}>{workouts.workouts.length ? 'Your next finish starts here.' : 'Your first workout is waiting.'}</Text>
                <Text style={styles.body}>No completed workouts in your recent history. Log a session at your own pace.</Text>
              </View>}
              {activity.ongoing ? <Text style={styles.body}>In progress · Started {workoutDate(activity.ongoing.started_at)}</Text> : null}
              <Button title={activity.ongoing ? 'Resume workout' : 'Start workout'}
                onPress={() => activity.ongoing ? openWorkout(activity.ongoing.id) : router.push('/workouts')}
                disabled={loggingOut} />
            </> : null}
          <View style={styles.cardFooter}>
            <Text style={styles.hint}>Browse your sessions or start a new workout.</Text>
            <Button title="Workouts" variant="secondary" onPress={() => router.push('/workouts')} disabled={loggingOut} />
            <Button title="Workout Progress" variant="secondary" onPress={() => router.push('/workout-progress')} disabled={loggingOut} />
          </View>
        </View>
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
            style={({ pressed }) => [styles.recentCard, wide && styles.column, pressed && styles.pressed]}>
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
        <Text style={styles.footerCopy}>Small steps. Stronger habits.</Text>
        <View style={styles.logout}>
          <Button title={loggingOut ? 'Logging out...' : 'Log out'} variant="secondary" onPress={handleLogout} disabled={loggingOut} />
        </View>
      </View>
      {logoutError ? <Text style={styles.error} accessibilityRole="alert">{logoutError}</Text> : null}
    </ScrollView>
  );
}

function SectionIcon({ kind }: { kind: 'profile' | 'budget' | 'workout' }) {
  const names = {
    profile: { ios: 'scope', android: 'target', web: 'target' },
    budget: { ios: 'creditcard', android: 'account_balance_wallet', web: 'account_balance_wallet' },
    workout: { ios: 'dumbbell', android: 'fitness_center', web: 'fitness_center' },
  } as const;
  return <View style={styles.icon} accessible={false} importantForAccessibility="no-hide-descendants">
    <SymbolView name={names[kind]} size={22} tintColor={colors.primary} />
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
  container: { width: '100%', maxWidth: 1280, alignSelf: 'center', padding: 32, paddingBottom: 40, gap: 28 },
  containerNarrow: { padding: 18, paddingBottom: 32, gap: 24 },
  topbar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 14 },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 10, flexShrink: 1 },
  brandMark: { height: 38, width: 38, backgroundColor: colors.primary, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  brandName: { color: colors.primary, fontSize: 20, fontWeight: '800', flexShrink: 1 },
  kicker: { color: colors.muted, fontSize: 10, fontWeight: '700', letterSpacing: 1.4 },
  welcome: { gap: 24, padding: 24, backgroundColor: '#eaf0e9', borderRadius: 22, borderWidth: 1, borderColor: '#dae4d8' },
  welcomeWide: { flexDirection: 'row', alignItems: 'center', padding: 32, gap: 40 },
  welcomeCopy: { flexGrow: 1, flexShrink: 1, minWidth: 0, gap: 8 },
  eyebrow: { color: colors.primary, fontSize: 13, fontWeight: '700', letterSpacing: 0.6 },
  title: { color: colors.text, fontSize: 38, lineHeight: 46, fontWeight: '800', marginVertical: 4 },
  titleNarrow: { fontSize: 29, lineHeight: 36 },
  subtitle: { color: colors.muted, fontSize: 16, lineHeight: 24, maxWidth: 490 },
  account: { color: colors.muted, fontSize: 12, lineHeight: 18, marginTop: 8 },
  profilePanel: { backgroundColor: colors.surface, borderRadius: 16, padding: 20, gap: 12, minWidth: 0 },
  profilePanelWide: { width: 300, flexShrink: 1 },
  goal: { color: colors.primary, fontSize: 23, lineHeight: 29, fontWeight: '700' },
  sectionHeading: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  headingCopy: { flex: 1, minWidth: 0, gap: 4 },
  icon: { width: 42, height: 42, borderRadius: 13, backgroundColor: '#eaf0e9', alignItems: 'center', justifyContent: 'center' },
  weekHeading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 14 },
  sectionTitle: { fontSize: 21, lineHeight: 28, fontWeight: '700', color: colors.text },
  weekBadge: { color: colors.primary, backgroundColor: '#eaf0e9', fontSize: 10, fontWeight: '700', letterSpacing: 1, padding: 10, borderRadius: 8 },
  grid: { gap: 20, alignItems: 'stretch' },
  gridWide: { flexDirection: 'row' },
  column: { flex: 1 },
  card: { minWidth: 0, padding: 20, borderWidth: 1, borderColor: colors.border, borderRadius: 20, backgroundColor: colors.surface, gap: 20 },
  cardTitle: { fontSize: 18, lineHeight: 24, fontWeight: '700', color: colors.text },
  body: { color: colors.muted, fontSize: 14, lineHeight: 21 },
  hint: { color: colors.muted, fontSize: 12, lineHeight: 18 },
  cardFooter: { gap: 12, marginTop: 'auto', paddingTop: 16, borderTopWidth: 1, borderColor: colors.border },
  workoutMetric: { flexDirection: 'row', alignItems: 'center', gap: 18 },
  metricValue: { color: colors.primary, fontSize: 52, lineHeight: 62, fontWeight: '800', fontVariant: ['tabular-nums'], flexShrink: 1 },
  metricLabel: { color: colors.text, fontSize: 16, fontWeight: '600' },
  latest: { borderRadius: 14, padding: 16, gap: 8, backgroundColor: colors.background },
  latestLabel: { color: colors.muted, fontSize: 12, lineHeight: 18 },
  latestDate: { color: colors.text, fontSize: 16, fontWeight: '600', lineHeight: 23 },
  inlineLink: { color: colors.primary, fontSize: 13, fontWeight: '700', lineHeight: 20 },
  activitySection: { gap: 16 },
  recentGrid: { gap: 14 },
  recentCard: { minWidth: 0, backgroundColor: colors.surface, borderRadius: 16, padding: 18, borderWidth: 1, borderColor: colors.border, gap: 10 },
  recentTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  status: { color: colors.primary, fontSize: 10, fontWeight: '800', letterSpacing: 1, flexShrink: 1 },
  statusOngoing: { color: '#80511b' },
  arrow: { color: colors.primary, fontSize: 21 },
  recentDate: { color: colors.text, fontSize: 16, lineHeight: 23, fontWeight: '600' },
  pressed: { opacity: 0.65 },
  feedback: { gap: 14, paddingVertical: 16 },
  skeleton: { height: 18, borderRadius: 6, backgroundColor: '#eaf0e9' },
  skeletonShort: { width: '60%' },
  footer: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 16, paddingTop: 20, borderTopWidth: 1, borderColor: colors.border },
  footerCopy: { color: colors.muted, fontSize: 13 },
  logout: { maxWidth: '100%' },
  error: { color: colors.error, fontSize: 13, lineHeight: 20 },
});
