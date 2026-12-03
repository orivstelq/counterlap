import { buildReplay } from '../replay/session.ts';
import { validateSession } from '../../domain/session/validate.ts';

export const MAX_SESSION_BYTES = 24 * 1024 * 1024;

export function permitsLocalImport(mode: string, hostname: string) {
  return mode === 'local-import' && ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
}

function withinStructuralLimits(root: unknown): boolean {
  let visited = 0;
  function check(value: unknown, depth: number): boolean {
    if (++visited > 1_800_000 || depth > 24) return false;
    if (typeof value === 'string') return value.length <= 4096;
    if (typeof value !== 'object' || value === null) return true;
    if (Array.isArray(value)) return value.length <= 250_000 && value.every((item: unknown) => check(item, depth + 1));
    const keys = Object.keys(value);
    return keys.length <= 40 && keys.every((key) => key.length <= 120 && check(Reflect.get(value, key), depth + 1));
  }
  return check(root, 0);
}

export async function readLocalSession(file: Pick<File, 'size' | 'text'>, allowed: boolean) {
  if (!allowed) return { ok: false as const, message: 'Local import is available in the loopback import mode.' };
  if (file.size > MAX_SESSION_BYTES) return { ok: false as const, message: 'Choose a canonical JSON file at most 24 MiB.' };
  let input: unknown;
  try {
    input = JSON.parse(await file.text());
  } catch {
    return { ok: false as const, message: 'The selected file could not be read as JSON. Choose a canonical session bundle.' };
  }
  if (!withinStructuralLimits(input)) {
    return { ok: false as const, message: 'The session exceeds the nesting, field or observation limits for local import.' };
  }
  const result = validateSession(input);
  if (!result.ok) {
    const { code, path, message } = result.issue;
    const field = path.slice(0, code === 'unknown-field' ? -1 : undefined).join('.') || 'session';
    return { ok: false as const, message: 'Invalid canonical bundle at ' + field + '. ' + message };
  }
  return buildReplay(result.session);
}
