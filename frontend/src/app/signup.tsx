import { useState } from 'react';
import { ScrollView, StyleSheet, Text } from 'react-native';
import { Link } from 'expo-router';
import Button from '../components/Button';
import TextField from '../components/TextField';
import { colors } from '../constants/theme';

type Errors = { email?: string; password?: string; confirm?: string };

export default function SignupScreen() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [message, setMessage] = useState('');

  function validate(): Errors {
    const found: Errors = {};
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) found.email = 'Enter a valid email address.';
    if (password.length < 8) found.password = 'Password must be at least 8 characters.';
    if (confirm !== password) found.confirm = 'Passwords do not match.';
    return found;
  }

  function handleSubmit() {
    const found = validate();
    setErrors(found);
    if (Object.keys(found).length > 0) {
      setMessage('');
      return;
    }
    // TODO: send email and password to Cian's register endpoint once it's ready
    setMessage('Looks good! Your account will be created once the backend is connected.');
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

      <Button title="Sign up" onPress={handleSubmit} />
      {message ? <Text style={styles.success}>{message}</Text> : null}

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
  footer: { fontSize: 15, color: colors.muted, textAlign: 'center' },
  link: { color: colors.primary, fontWeight: '600' },
});