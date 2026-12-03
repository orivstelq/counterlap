export type IssueCode =
  | 'required'
  | 'type'
  | 'range'
  | 'unknown-field'
  | 'unsupported-version'
  | 'duplicate'
  | 'reference'
  | 'order'
  | 'coverage'
  | 'consistency'
  | 'provenance';

export type Path = readonly (string | number)[];
export type ValidationIssue = { code: IssueCode; path: Path; message: string };

export class InvalidSession extends Error {
  readonly issue: ValidationIssue;

  constructor(issue: ValidationIssue) {
    super(issue.message);
    this.issue = issue;
  }
}

export function invalid(path: Path, code: IssueCode, message: string): never {
  throw new InvalidSession({ code, path, message });
}

export type Decoder<T> = (value: unknown, path: Path) => T;
type Output<D> = D extends Decoder<infer T> ? T : never;

export function readObject(value: unknown, path: Path): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    invalid(path, 'type', 'Expected a JSON object.');
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    invalid(path, 'type', 'Expected a plain JSON object.');
  }
  return value as Record<string, unknown>;
}

export function field(record: Record<string, unknown>, key: string, path: Path): unknown {
  const property = Object.getOwnPropertyDescriptor(record, key);
  if (!property) invalid([...path, key], 'required', 'Required field is missing.');
  if (!Object.hasOwn(property, 'value')) {
    invalid([...path, key], 'type', 'Expected a JSON data property.');
  }
  return property.value;
}

export function object<T>(fields: { [K in keyof T]: Decoder<T[K]> }): Decoder<T> {
  return (value, path) => {
    const record = readObject(value, path);
    const result = {} as T;
    for (const key of Object.keys(record)) {
      if (!Object.hasOwn(fields, key)) invalid([...path, key], 'unknown-field', 'Unknown field.');
    }
    for (const key in fields) {
      result[key] = fields[key](field(record, key, path), [...path, key]);
    }
    return result;
  };
}

export function list<T>(decode: Decoder<T>): Decoder<T[]> {
  return (value, path) => {
    if (!Array.isArray(value)) invalid(path, 'type', 'Expected an array.');
    return Array.from(value, (item: unknown, index) => decode(item, [...path, index]));
  };
}

export function nullable<T>(decode: Decoder<T>): Decoder<T | null> {
  return (value, path) => value === null ? null : decode(value, path);
}

export function text(value: unknown, path: Path): string {
  if (typeof value !== 'string') invalid(path, 'type', 'Expected a string.');
  if (value.trim().length === 0) invalid(path, 'range', 'Expected non-blank text.');
  return value;
}

export function identifier(value: unknown, path: Path): string {
  const result = text(value, path);
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(result)) {
    invalid(path, 'range', 'Expected a lowercase identifier using letters, digits, dots, dashes or underscores.');
  }
  return result;
}

export function number(value: unknown, path: Path): number {
  if (typeof value !== 'number') invalid(path, 'type', 'Expected a number.');
  if (!Number.isFinite(value)) invalid(path, 'range', 'Expected a finite number.');
  return value;
}

export function integer(minimum: number, maximum = Number.MAX_SAFE_INTEGER): Decoder<number> {
  return (value, path) => {
    const result = number(value, path);
    if (!Number.isSafeInteger(result) || result < minimum || result > maximum) {
      invalid(path, 'range', 'Expected a safe integer between ' + minimum + ' and ' + maximum + '.');
    }
    return result;
  };
}

export function choice<const T extends readonly string[]>(...options: T): Decoder<T[number]> {
  return (value, path) => {
    const match = options.find((option) => option === value);
    if (match === undefined) invalid(path, 'type', 'Expected one of ' + options.join(', ') + '.');
    return match;
  };
}

export function literal<const T extends string | number>(expected: T): Decoder<T> {
  return (value, path) => {
    if (value !== expected) invalid(path, 'type', 'Expected ' + expected + '.');
    return expected;
  };
}

export function tagged<T extends Record<string, Decoder<unknown>>>(
  key: string, variants: T,
): Decoder<Output<T[keyof T]>>;
export function tagged(
  key: string, variants: Record<string, Decoder<unknown>>,
): Decoder<unknown> {
  return (value, path) => {
    const kind = field(readObject(value, path), key, path);
    const decode = typeof kind === 'string' && Object.hasOwn(variants, kind) ? variants[kind] : undefined;
    if (!decode) invalid([...path, key], 'type', 'Expected one of ' + Object.keys(variants).join(', ') + '.');
    return decode(value, path);
  };
}
