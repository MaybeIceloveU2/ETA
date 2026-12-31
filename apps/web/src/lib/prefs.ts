/** Small UI preferences kept between visits. Storage can be blocked (private mode), so never throw. */
export function readPref(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writePref(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // storage blocked: the preference lasts for this visit only
  }
}
