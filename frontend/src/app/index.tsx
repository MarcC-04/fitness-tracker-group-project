import { useAuthenticatedSession } from '../hooks/useAuthenticatedSession';
import SessionStatus from '../components/SessionStatus';

export default function HomeScreen() {
  const { sessionError, retrySession } = useAuthenticatedSession(true);

  // The shared session check replaces this entry with Login or Dashboard.
  return <SessionStatus error={sessionError} onRetry={retrySession} />;
}
