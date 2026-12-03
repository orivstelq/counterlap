export type Appearance = 'system' | 'light' | 'dark';

const storageKey = 'raceops-appearance';

export function parseAppearance(value: string | null): Appearance {
  return value === 'light' || value === 'dark' ? value : 'system';
}

export function readAppearance(): Appearance {
  try {
    return parseAppearance(window.localStorage.getItem(storageKey));
  } catch {
    return 'system';
  }
}

export function saveAppearance(appearance: Appearance): void {
  try {
    window.localStorage.setItem(storageKey, appearance);
  } catch {
    // Appearance stays active for this page if storage is unavailable.
  }
}
