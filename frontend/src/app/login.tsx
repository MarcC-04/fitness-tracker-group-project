import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, type TextInput } from 'react-native';
import { Link, useRouter } from 'expo-router';
import AuthLayout from '../components/AuthLayout';
import Button from '../components/Button';
import TextField from '../components/TextField';
import { colors } from '../constants/theme';
import { saveSession, SessionStorageError, subscribeToSessionClear } from '../lib/session';
import { authRequest, AuthRequestTimeoutError } from '../lib/authRequest';

const API_URL = process.env.EXPO_PUBLIC_API_URL;

type Errors = { email?: string; password?: string };

export default function LoginScreen() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const submitting = useRef(false);
  const passwordRef = useRef<TextInput>(null);

  // Tabs keep Login mounted, so listen for session changes even while hidden.
  useEffect(() => subscribeToSessionClear(() => {
    setEmail('');
    setPassword('');
  }), []);

  async function handleSubmit() {
    // Keyboard events can repeat before the loading state has rendered.
    if (submitting.current) return;
    const found: Errors = {};
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) found.email = 'Enter a valid email address.';
    if (password.length === 0) found.password = 'Enter your password.';
    setErrors(found);
    setMessage('');
    if (Object.keys(found).length > 0) return;

    submitting.current = true;
    setLoading(true);
    let responseReceived = false;
    try {
      const { res, data } = await authRequest(`${API_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), password }),
      }, async (res) => {
        responseReceived = true;
        return { res, data: res.status === 200 ? await res.json() : null };
      });

      if (res.status === 200) {
        await saveSession({
          access_token: data.session.access_token,
          expires_at: data.session.expires_at,
          user: data.user,
        });
        setPassword('');
        router.replace('/dashboard');
      } else if (res.status === 401) {
        setMessage("Incorrect email or password, or your email hasn't been confirmed yet.");
      } else if (res.status === 400) {
        setMessage('Please check your email and password and try again.');
      } else if (res.status === 429) {
        setMessage('Too many attempts. Please wait a minute and try again.');
      } else {
        setMessage('Log in is unavailable right now. Please try again later.');
      }
    } catch (error) {
      setMessage(error instanceof SessionStorageError
        ? 'Unable to save your session. Check device storage and try again.'
        : error instanceof AuthRequestTimeoutError
          ? 'Request timed out. Check your connection and try again.'
          : responseReceived
            ? 'The server returned an invalid login response. Please try again.'
            : "Can't reach the server. Is the backend running?");
    } finally {
      submitting.current = false;
      setLoading(false);
    }
  }

  return (
    <AuthLayout title="Welcome back">

      <TextField
        label="Email"
        value={email}
        onChangeText={setEmail}
        placeholder="you@example.com"
        autoCapitalize="none"
        keyboardType="email-address"
        autoComplete="email"
        returnKeyType="next"
        submitBehavior="submit"
        onSubmitEditing={() => passwordRef.current?.focus()}
        error={errors.email}
      />
      <TextField
        label="Password"
        inputRef={passwordRef}
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        returnKeyType="go"
        onSubmitEditing={handleSubmit}
        error={errors.password}
      />

      <Button
        title={loading ? 'Logging in...' : 'Log in'}
        onPress={handleSubmit}
        disabled={loading}
      />
      {message ? <Text style={styles.error} accessibilityRole="alert">{message}</Text> : null}

      <Text style={styles.footer}>
        New here?{' '}
        <Link href="/signup" style={styles.link}>Create an account</Link>
      </Text>
    </AuthLayout>
  );
}

const styles = StyleSheet.create({
  error: { color: colors.error, fontSize: 15 },
  footer: { fontSize: 15, color: colors.muted, textAlign: 'center' },
  link: { color: colors.primary, fontWeight: '600' },
});
