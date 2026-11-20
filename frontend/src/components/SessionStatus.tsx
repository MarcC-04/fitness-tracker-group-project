import { StyleSheet, Text, View } from 'react-native';
import Button from './Button';
import { colors } from '../constants/theme';

type Props = { error: string; onRetry: () => void };

export default function SessionStatus({ error, onRetry }: Props) {
  return (
    <View style={styles.container}>
      <Text style={styles.text} accessibilityRole={error ? 'alert' : undefined}>
        {error || 'Checking your session...'}
      </Text>
      {error ? <Button title="Try again" onPress={onRetry} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 16, width: '100%', maxWidth: 480, alignSelf: 'center' },
  text: { color: colors.text },
});