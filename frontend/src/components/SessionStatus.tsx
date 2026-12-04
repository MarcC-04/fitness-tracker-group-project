import { StyleSheet, Text, View } from 'react-native';
import Button from './Button';
import { colors, surfaces } from '../constants/theme';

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
  container: { ...surfaces.card, margin: 24, width: 'auto', maxWidth: 480, alignSelf: 'center' },
  text: { color: colors.text },
});
