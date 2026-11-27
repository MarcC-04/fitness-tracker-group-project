import { Stack } from 'expo-router';
import { colors } from '../constants/theme';

export default function RootLayout() {
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.surface },
        headerTintColor: colors.text,
        contentStyle: { backgroundColor: colors.background },
      }}
    >
      <Stack.Screen name="index" options={{ title: 'Fitness App' }} />
      <Stack.Screen name="signup" options={{ title: 'Sign up' }} />
      <Stack.Screen name="login" options={{ title: 'Log in' }} />
      <Stack.Screen name="dashboard" options={{ title: 'Dashboard' }} />
      <Stack.Screen name="workouts" options={{ title: 'Workouts' }} />
      <Stack.Screen name="workout-progress" options={{ title: 'Workout Progress' }} />
      <Stack.Screen name="food-log" options={{ title: 'Food log' }} />
      <Stack.Screen name="budget" options={{ title: 'Food budget' }} />
      <Stack.Screen name="treat-roulette" options={{ title: 'Spin Your Savings' }} />
      <Stack.Screen name="profile" options={{ title: 'Your profile' }} />
    </Stack>
  );
}