import { useState } from 'react';
import { ScrollView, StyleSheet, Text } from 'react-native';
import { Link } from 'expo-router';
import Button from '../components/Button';
import TextField from '../components/TextField';
import { colors } from '../constants/theme';

type Errors = { email?: string; password?: string };

export default function LoginScreen() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [message, setMessage] = useState('');

  function handleSubmit() {
    const found: Errors = {};
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) found.email = 'Enter a valid email address.';
    if (password.length === 0) found.password = 'Enter your password.';
    setErrors(found);

    if (Object.keys(found).length > 0) {
      setMessage('');
      return;
    }
    // TODO: send email and password to Sean's login endpoint once it's ready
    setMessage('Looks good! You will be logged in once the backend is connected.');
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>Welcome back</Text>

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
        secureTextEntry
        error={errors.password}
      />

      <Button title="Log in" onPress={handleSubmit} />
      {message ? <Text style={styles.success}>{message}</Text> : null}

      <Text style={styles.footer}>
        New here?{' '}
        <Link href="/signup" style={styles.link}>Create an account</Link>
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 16, width: '100%', maxWidth: 480, alignSelf: 'center' },
  title: { fontSize: 26, fontWeight: '700', color: colors.text },
  success: { color: colors.success, fontSize: 15 },
  footer: { fontSize: 15, color: colors.muted, textAlign: 'center' },
  link: { color: colors.primary, fontWeight: '600' },
});