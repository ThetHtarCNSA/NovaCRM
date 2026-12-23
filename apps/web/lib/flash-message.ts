/**
 * A one-time message carried to the next page of this tab (e.g. "deleted"
 * after a record page sends the user back to the list). Kept in
 * sessionStorage, so it never lands in the URL or history.
 */
const KEY = 'novacrm.flash';

export function setFlashMessage(text: string): void {
  try {
    sessionStorage.setItem(KEY, text);
  } catch {
    // Storage unavailable (private mode quota): the message is only a nicety.
  }
}

/** Reads and clears the message; null when there is none. */
export function takeFlashMessage(): string | null {
  try {
    const text = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    return text;
  } catch {
    return null;
  }
}
