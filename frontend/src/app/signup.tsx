import { useState } from 'react';
import { ScrollView, StyleSheet, Text } from 'react-native';
import { Link, useRouter } from 'expo-router';
import Button from '../components/Button';
import TextField from '../components/TextField';
import { colors } from '../constants/theme';
import { authRequest, AuthRequestTimeoutError } from '../lib/authRequest';

const API_URL = process.env.EXPO_PUBLIC_API_URL;

type Errors = { email?: string; password?: string; confirm?: string };

export default function SignupScreen() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [message, setMessage] = useState('');
  const [isError, setIsError] = useState(false);
  const [loading, setLoading] = useState(false);

  function validate(): Errors {
    const found: Errors = {};
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) found.email = 'Enter a valid email address.';
    if (password.length < 8) found.password = 'Password must be at least 8 characters.';
    if (confirm !== password) found.confirm = 'Passwords do not match.';
    return found;
  }

  async function handleSubmit() {
    const found = validate();
    setErrors(found);
    setMessage('');
    if (Object.keys(found).length > 0) return;

    setLoading(true);
    try {
      const res = await authRequest(`${API_URL}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), password }),
      }, (res) => res);

      if (res.status === 202) {
        setIsError(false);
        setMessage('Registration request received. If confirmation is required, check your email before logging in.');
      } else if (res.status === 400) {
        setIsError(true);
        setMessage('Please check your email and password and try again.');
      } else if (res.status === 429) {
        setIsError(true);
        setMessage('Too many attempts. Please wait a minute and try again.');
      } else {
        setIsError(true);
        setMessage('Sign up is unavailable right now. Please try again later.');
      }
    } catch (error) {
      setIsError(true);
      setMessage(error instanceof AuthRequestTimeoutError
        ? 'Request timed out. Check your connection and try again.'
        : "Can't reach the server. Is the backend running?");
    } finally {
      setLoading(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>Create your account</Text>

      <TextField
        label="Email"
        value={email}
        onChangeText={setEmail}
        placeholder="you@example.com"
        autoCapitalize="none"
        keyboardType="email-address"
        autoComplete="email"
        error={errors.email}
      />
      <TextField
        label="Password"
        value={password}
        onChangeText={setPassword}
        placeholder="At least 8 characters"
        secureTextEntry
        error={errors.password}
      />
      <TextField
        label="Confirm password"
        value={confirm}
        onChangeText={setConfirm}
        secureTextEntry
        error={errors.confirm}
      />

      <Button
        title={loading ? 'Creating account...' : 'Sign up'}
        onPress={handleSubmit}
        disabled={loading}
      />

      {message ? (
        <Text style={isError ? styles.error : styles.success}>{message}</Text>
      ) : null}

      {message && !isError ? (
        <Button title="Go to Log in" variant="secondary" onPress={() => router.push('/login')} />
      ) : null}

      <Text style={styles.footer}>
        Already have an account?{' '}
        <Link href="/login" style={styles.link}>Log in</Link>
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 16, width: '100%', maxWidth: 480, alignSelf: 'center' },
  title: { fontSize: 26, fontWeight: '700', color: colors.text },
  success: { color: colors.success, fontSize: 15 },
  error: { color: colors.error, fontSize: 15 },
  footer: { fontSize: 15, color: colors.muted, textAlign: 'center' },
  link: { color: colors.primary, fontWeight: '600' },
});