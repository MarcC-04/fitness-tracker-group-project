// Runtime-only state: shared across screens, reset when the app reloads/restarts.
let dismissed = false;
const listeners = new Set<() => void>();

export const isSavingsDiscoveryDismissed = () => dismissed;
export const savingsDiscoveryServerSnapshot = () => true;

export function subscribeToSavingsDiscovery(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function dismissSavingsDiscovery() {
  if (dismissed) return;
  dismissed = true;
  listeners.forEach(listener => listener());
}
