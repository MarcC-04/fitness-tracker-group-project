export type CoachMessage = { role: 'user' | 'model'; text: string };
export const COACH_REQUEST_TIMEOUT_MS = 25_000;

export class CoachRequestError extends Error {
  constructor(message: string, public status?: number) {
    super(message);
    this.name = 'CoachRequestError';
  }
}

const errors: Record<string, string> = {
  COACH_NOT_CONFIGURED: 'The AI coach is not configured on the backend. Ask the team to set GEMINI_API_KEY.',
  COACH_CONFIGURATION_ERROR: 'The coach’s Gemini credentials, permissions or model need attention on the backend.',
  COACH_RATE_LIMITED: 'The coach’s Gemini quota or rate limit has been reached. Please try again later.',
  COACH_TIMEOUT: 'The coach took too long to respond. Please try again.',
  COACH_EMPTY_REPLY: 'The coach could not produce a reply. Please rephrase your question and try again.',
  COACH_UPSTREAM_ERROR: 'The coach service is unavailable right now. Please try again later.',
  INVALID_CHAT_REQUEST: 'Your message could not be sent. Keep it under 4000 characters and try again.',
};

export async function sendCoachMessage(messages: CoachMessage[], token: string, signal?: AbortSignal): Promise<string> {
  const baseUrl = process.env.EXPO_PUBLIC_API_URL?.trim().replace(/\/+$/, '');
  if (!baseUrl) throw new CoachRequestError('The app’s backend URL is not configured. Set EXPO_PUBLIC_API_URL and restart Expo.');
  const controller = new AbortController();
  const cancellation = new Error('Coach request cancelled.'); cancellation.name = 'AbortError';
  if (signal?.aborted) throw cancellation;
  let abort = () => controller.abort();
  const cancelled = new Promise<never>((resolve, reject) => {
    abort = () => { controller.abort(); reject(cancellation); };
  });
  signal?.addEventListener('abort', abort, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((resolve, reject) => {
    timer = setTimeout(() => {
      reject(new CoachRequestError('The coach took too long to respond. Please try again.'));
      controller.abort();
    }, COACH_REQUEST_TIMEOUT_MS);
  });
  try {
    return await Promise.race([(async () => {
      const response = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ messages }), signal: controller.signal,
      });
      const data = await response.json().catch(() => null);
      if (response.status === 401) throw new CoachRequestError('Your session has expired. Please sign in again.', 401);
      if (!response.ok) {
        const code = typeof data?.code === 'string' ? data.code : '';
        throw new CoachRequestError(errors[code] || 'The coach request could not be completed. Please try again later.', response.status);
      }
      if (typeof data?.reply !== 'string' || !data.reply.trim()) throw new CoachRequestError('The backend returned an invalid coach response. Please try again.');
      return data.reply.trim();
    })(), deadline, cancelled]);
  } catch (error) {
    if (error instanceof CoachRequestError || controller.signal.aborted) throw error;
    throw new CoachRequestError('Could not reach the backend. Check your connection and backend address, then try again.');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}
