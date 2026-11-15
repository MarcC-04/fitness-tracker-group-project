import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

const KEY = 'auth_session';

export type Session = {
  access_token: string;
  expires_at: number;
  user: { id: string; email: string };
};

export async function saveSession(session: Session) {
  const value = JSON.stringify(session);
  if (Platform.OS === 'web') {
    localStorage.setItem(KEY, value);
  } else {
    await SecureStore.setItemAsync(KEY, value);
  }
}

export async function getSession(): Promise<Session | null> {
  const value =
    Platform.OS === 'web' ? localStorage.getItem(KEY) : await SecureStore.getItemAsync(KEY);
  if (!value) return null;

  const session: Session = JSON.parse(value);
  // Treat an expired token as logged out
  if (session.expires_at * 1000 < Date.now()) {
    await clearSession();
    return null;
  }
  return session;
}

export async function clearSession() {
  if (Platform.OS === 'web') {
    localStorage.removeItem(KEY);
  } else {
    await SecureStore.deleteItemAsync(KEY);
  }
}