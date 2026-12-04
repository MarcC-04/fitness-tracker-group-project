import { Pressable, Text } from 'react-native';
import { Tabs, router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import type { ColorValue } from 'react-native';
import { colors } from '../constants/theme';

type IconName = keyof typeof Ionicons.glyphMap;

function tabIcon(name: IconName) {
  return function TabIcon({ color, size }: { color: ColorValue; size: number }) {
    return <Ionicons name={name} color={color as string} size={size} />;
  };
}

function gregButton() {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Open Greg the GetFitGetRich AI Fitness Support ChatBot"
      onPress={() => router.push('/aisupportbot')}
      style={({ pressed }) => ({
        backgroundColor: colors.primary,
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: 12,
        marginRight: 12,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Text style={{ color: colors.primaryText, fontWeight: '700', fontSize: 13 }}>
        Ask Greg the GetFitGetRich AI Fitness Support ChatBot
      </Text>
    </Pressable>
  );
}

function bmrBackButton() {
  return <Pressable accessibilityRole="button" accessibilityLabel="Back from BMR Calculator"
    onPress={() => router.canGoBack() ? router.back() : router.navigate('/profile')}
    style={{ minHeight: 44, paddingHorizontal: 12, justifyContent: 'center' }}>
    <Text style={{ color: colors.primary }}>Back</Text>
  </Pressable>;
}

// Pages for logged-out users: no tab and no tab bar
const loggedOut = { href: null, tabBarStyle: { display: 'none' as const } };

export default function RootLayout() {
  return (
    <Tabs
      backBehavior="history"
      screenOptions={{
        headerStyle: { backgroundColor: colors.surface },
        headerTintColor: colors.text,
        sceneStyle: { backgroundColor: colors.background },
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.border },
      }}
    >
      {/* The 5 tabs, in order */}
      <Tabs.Screen
        name="dashboard"
        options={{ title: 'Home', headerTitle: 'Dashboard', tabBarIcon: tabIcon('home-outline'), headerRight: gregButton }}
      />
      <Tabs.Screen
        name="workouts"
        options={{ title: 'Workouts', tabBarIcon: tabIcon('barbell-outline') }}
      />
      <Tabs.Screen
        name="budget"
        options={{ title: 'Budget', headerTitle: 'Food budget', tabBarIcon: tabIcon('wallet-outline') }}
      />
      <Tabs.Screen
        name="profile"
        options={{ title: 'Profile', headerTitle: 'Your profile', tabBarIcon: tabIcon('person-outline') }}
      />
      <Tabs.Screen
        name="info"
        options={{ title: 'Info', tabBarIcon: tabIcon('information-circle-outline') }}
      />

      {/* Logged-in pages reached from other screens: no tab, but the tab bar stays visible */}
      <Tabs.Screen name="workout-progress" options={{ title: 'Workout Progress', href: null }} />
      <Tabs.Screen name="treat-roulette" options={{ title: 'Spin Your Savings', href: null }} />
      <Tabs.Screen name="food-log" options={{ title: 'Food log', href: null }} />
      <Tabs.Screen name="bmrcalculator" options={{ title: 'BMR Calculator', href: null, headerLeft: bmrBackButton }} />
      <Tabs.Screen name="aisupportbot" options={{ title: 'Greg the AI Support ChatBot', href: null }} />

      {/* Logged-out pages: no tab bar */}
      <Tabs.Screen name="index" options={{ title: 'Fitness App', ...loggedOut }} />
      <Tabs.Screen name="login" options={{ title: 'Log in', ...loggedOut }} />
      <Tabs.Screen name="signup" options={{ title: 'Sign up', ...loggedOut }} />
    </Tabs>
  );
}