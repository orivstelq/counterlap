import { afterEach, describe, expect, it, vi } from 'vitest';
import { readAppearance, saveAppearance } from '../src/app/appearance';

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubStorage(initialValue?: string) {
  let value = initialValue ?? null;

  vi.stubGlobal('window', {
    localStorage: {
      getItem: () => value,
      setItem: (_key: string, next: string) => {
        value = next;
      },
    },
  });
}

describe('appearance preference', () => {
  it.each([undefined, 'unknown'])('uses the system appearance for %s', (stored) => {
    stubStorage(stored);
    expect(readAppearance()).toBe('system');
  });

  it.each(['light', 'dark', 'system'] as const)('remembers %s after saving', (appearance) => {
    stubStorage('unknown');
    saveAppearance(appearance);
    expect(readAppearance()).toBe(appearance);
  });

  it('falls back safely when access to browser storage is blocked', () => {
    vi.stubGlobal('window', {
      get localStorage() {
        throw new DOMException('Storage access blocked', 'SecurityError');
      },
    });

    expect(readAppearance()).toBe('system');
    expect(() => saveAppearance('dark')).not.toThrow();
  });
});
