import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

const API_URL = process.env.EXPO_PUBLIC_API_URL;

export default function Index() {
  const [status, setStatus] = useState('Checking backend...');

  useEffect(() => {
    fetch(`${API_URL}/api/health`)
      .then((res) => res.json())
      .then((data) => setStatus('Backend connected: ' + JSON.stringify(data)))
      .catch(() => setStatus('Backend not reachable. Is it running?'));
  }, []);

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Fitness App</Text>
      <Text>{status}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  title: { fontSize: 32, fontWeight: '700' },
});