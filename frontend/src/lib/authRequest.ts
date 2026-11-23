export class AuthRequestTimeoutError extends Error {
  constructor() {
    super('Authentication request timed out.');
    this.name = 'AuthRequestTimeoutError';
  }
}

// Keep the deadline active through response parsing. Racing also handles a
// transport that fails to settle when aborted; late results cannot reach callers.
export async function authRequest<T>(
  url: string,
  options: RequestInit,
  readResponse: (response: Response) => T | Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new AuthRequestTimeoutError());
      controller.abort();
    }, 10_000);
  });
  try {
    return await Promise.race([
      (async () => readResponse(await fetch(url, { ...options, signal: controller.signal })))(),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
  }
}
