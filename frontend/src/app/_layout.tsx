import { Tabs, router } from 'expo-router';
import Head from 'expo-router/head';
import { Ionicons } from '@expo/vector-icons'; 
import { Pressable, Text, useWindowDimensions, type ColorValue } from 'react-native';
import { colors } from '../constants/theme';

type IconName = keyof typeof Ionicons.glyphMap;

function tabIcon(name: IconName) {
  return function TabIcon({ color, size }: { color: ColorValue; size: number }) {
    return (
      <Ionicons name={name} color={color as string} size={size} />
    );
  };
}
 
function CoachShortcut() {
  const { width } = useWindowDimensions();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Open AI Fitness Coach"
      onPress={() => router.navigate('/aisupportbot')}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: 44,
        marginRight: 8,
        gap: 6, 
        opacity: pressed ? 0.7 : 1,
      })}
    >
    {width >= 600 ? <Text
      style={{
      color: colors.onDark,
      fontSize: 13,
      fontWeight: '800',
      letterSpacing: -0.1,
    }}
    >
      AI Fitness Coach
    </Text> : null}
    <Ionicons name="chatbubbles-outline" size={23} color={colors.onDark} />
    </Pressable>
  );
}

function bmrBackButton() {
  return <Pressable accessibilityRole="button" accessibilityLabel="Back from BMR Calculator"
    onPress={() => router.canGoBack() ? router.back() : router.navigate('/profile')}
    style={{ minHeight: 44, paddingHorizontal: 12, justifyContent: 'center' }}>
    <Text style={{ color: colors.onDark }}>Back</Text>
  </Pressable>;
}

// Pages for logged-out users: no tab and no tab bar
const loggedOut = { href: null, tabBarStyle: { display: 'none' as const } };

function BrandTitle() {
  const { width } = useWindowDimensions();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Go to dashboard"
      onPress={() => router.navigate('/dashboard')}
      style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
    >
      <Text
        numberOfLines={1}
        style={{
          color: colors.onDark,
          fontSize: width < 600 ? 22 : 26,
          fontWeight: '700',
          letterSpacing: -0.5,
        }}
      >
        getfit<Text style={{ color: colors.accent }}>getrich</Text>
      </Text>
    </Pressable>
  );
}

export default function RootLayout() {
  const { width } = useWindowDimensions();
  return (
    <>
    <Head>
      <title>GetFitGetRich</title>
    </Head>
    <Tabs
      backBehavior="history"
      screenOptions={{
        headerStyle: { backgroundColor: colors.navy },
        headerTintColor: colors.onDark,
        headerTitle: BrandTitle,
        headerRight: CoachShortcut,
        headerTitleAlign: 'left',
        headerShadowVisible: false,
        sceneStyle: { backgroundColor: colors.background },
        tabBarLabelStyle: { fontSize: width < 400 ? 10 : 11, lineHeight: 16, height: 16, marginHorizontal: 0 },
        tabBarActiveTintColor: colors.onDark,
        tabBarActiveBackgroundColor: colors.navySurface,
        tabBarItemStyle: { borderRadius: 10, marginHorizontal: width < 400 ? 2 : 4, marginVertical: 6, minHeight: 44 },
        tabBarInactiveTintColor: colors.onDarkMuted,
        tabBarStyle: { backgroundColor: colors.navy, borderTopColor: colors.navySurface, minHeight: 68 },
      }}
    >
      {/* The 5 tabs, in order */}
      <Tabs.Screen
        name="dashboard"
        options={{ title: 'Home', tabBarIcon: tabIcon('home-outline') }}
      />
      <Tabs.Screen
        name="workouts"
        listeners={({ navigation }) => ({
          tabPress: (event) => {
            event.preventDefault();
            navigation.navigate('workouts', { workoutId: undefined });
          },
        })}
        options={{ title: 'Workouts', tabBarIcon: tabIcon('barbell-outline') }}
      />
      <Tabs.Screen
        name="food-log"
        options={{ title: 'Food Log', tabBarIcon: tabIcon('restaurant-outline') }}
      />
      <Tabs.Screen
        name="budget"
        options={{ title: 'Budget', tabBarIcon: tabIcon('wallet-outline') }}
      />
      <Tabs.Screen
        name="profile"
        options={{ title: 'Profile', tabBarIcon: tabIcon('person-outline') }}
      />

      {/* Logged-in pages reached from other screens: no tab, but the tab bar stays visible */}
      <Tabs.Screen name="workout-progress" options={{ title: 'Workout Progress', href: null }} />
      <Tabs.Screen name="treat-roulette" options={{ title: 'Spin Your Savings', href: null }} />
      <Tabs.Screen name="info" options={{ title: 'Info', href: null }} />

      <Tabs.Screen name="bmrcalculator" options={{ title: 'BMR Calculator', href: null, headerLeft: bmrBackButton }} />
      <Tabs.Screen name="aisupportbot" options={{ title: 'AI Fitness Coach', href: null }} />

      {/* Logged-out pages: no tab bar */}
      <Tabs.Screen name="index" options={{ title: 'Fitness App', ...loggedOut, headerShown: false }} />
      <Tabs.Screen name="login" options={{ title: 'Log in', ...loggedOut, headerShown: false }} />
      <Tabs.Screen name="signup" options={{ title: 'Sign up', ...loggedOut, headerShown: false }} />
    </Tabs>
    </>
  );
}
