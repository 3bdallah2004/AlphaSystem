// Preferences and convenience history must not prevent rendering in private/blocked storage.
export function readStoredValue(key: string): string | null {
  try { return window.localStorage.getItem(key); } catch { return null; }
}

export function writeStoredValue(key: string, value: string): void {
  try { window.localStorage.setItem(key, value); } catch { /* Optional persistence. */ }
}

export function readSession(key: string): string | null {
  try { return window.sessionStorage.getItem(key); } catch { return null; }
}

export function writeSession(key: string, value: string): void {
  try {
    if (value) window.sessionStorage.setItem(key, value);
    else window.sessionStorage.removeItem(key);
  } catch { /* Keep the in-memory draft when storage is unavailable. */ }
}
