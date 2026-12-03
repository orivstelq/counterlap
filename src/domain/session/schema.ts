import {
  choice, identifier, integer, invalid, list, literal, nullable, number, object, tagged, text,
} from './decode.ts';
import type { Decoder, Path } from './decode.ts';

export const SCHEMA_VERSION = 1;

const origin = choice('synthetic', 'historical');
const compounds = ['soft', 'medium', 'hard', 'intermediate', 'wet'] as const;
const tyre = choice(...compounds);
const time = integer(0);
const positiveInteger = integer(1);
const interval = object({ startMs: time, endMs: time });
const gap = object({ startMs: time, endMs: time, provenanceId: identifier });
const coverage = object({ observed: list(interval), gaps: list(gap) });

function date(value: unknown, path: Path): string {
  const result = text(value, path);
  const parsed = new Date(result + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(result) || !Number.isFinite(parsed.valueOf())
    || parsed.toISOString().slice(0, 10) !== result) {
    invalid(path, 'range', 'Expected a valid UTC date in YYYY-MM-DD format.');
  }
  return result;
}

const source = object({
  id: identifier,
  type: origin,
  name: text,
  reference: text,
  date,
  license: text,
  generator: nullable(object({ version: text, seed: integer(0, 0xffffffff) })),
});

const basis = {
  id: identifier,
  sourceId: identifier,
  coverage: list(interval),
  limitations: list(text),
};

function derived<const T extends 'reconstructed' | 'modeled'>(classification: T) {
  return object({ ...basis, classification: literal(classification), method: text });
}

const provenance = tagged('classification', {
  recorded: object({ ...basis, classification: literal('recorded') }),
  reconstructed: derived('reconstructed'),
  modeled: derived('modeled'),
  unavailable: object({
    ...basis,
    classification: literal('unavailable'),
    reason: choice('missing', 'invalid', 'outside-coverage'),
  }),
});

export type Observation<T> = { value: T | null; provenanceId: string };

function observation<T>(value: Decoder<T>): Decoder<Observation<T>> {
  return object({ value: nullable(value), provenanceId: identifier });
}

const participant = object({
  id: identifier, name: text, displayNumber: text, startingTyre: observation(tyre),
});
const circuit = object({
  id: identifier,
  name: text,
  geometry: object({
    provenanceId: identifier,
    points: list(object({ xM: number, yM: number, distanceM: number })),
    sectorEndsM: list(number),
  }),
});

const eventBase = { id: identifier, timeMs: time, sequence: time, provenanceId: identifier };
const participantEvent = { ...eventBase, participantId: identifier };
const lapEvent = { ...participantEvent, lap: positiveInteger };
const durationMs = observation(positiveInteger);
const event = tagged('type', {
  'lap-start': object({ ...lapEvent, type: literal('lap-start') }),
  'lap-end': object({ ...lapEvent, type: literal('lap-end'), durationMs }),
  'sector-end': object({ ...lapEvent, type: literal('sector-end'), sector: positiveInteger, durationMs }),
  'pit-entry': object({ ...participantEvent, type: literal('pit-entry') }),
  'pit-exit': object({
    ...participantEvent,
    type: literal('pit-exit'),
    entryEventId: observation(identifier),
    tyreChange: observation(choice(...compounds, 'unchanged')),
  }),
  classification: object({
    ...eventBase,
    type: literal('classification'),
    standings: list(object({
      participantId: identifier,
      rank: observation(positiveInteger),
      status: observation(choice('running', 'finished', 'retired', 'not-classified')),
    })),
  }),
});

export const CHANNEL_UNITS = { speed: 'm/s', throttle: 'ratio', brake: 'ratio', gear: 'ordinal' } as const;
const channel = choice('speed', 'throttle', 'brake', 'gear');
const channelDefinition = object({ id: channel, unit: text });

function stream<T>(sample: Decoder<T>) {
  return { participantId: identifier, coverage, samples: list(sample) };
}

const sessionFields = {
  id: identifier,
  metadata: object({ name: text, origin, sourceId: identifier }),
  durationMs: positiveInteger,
  sources: list(source),
  provenance: list(provenance),
  participants: list(participant),
  circuit,
  events: object({ coverage, entries: list(event) }),
  positions: list(object(stream(object({ timeMs: time, distanceM: observation(number) })))),
  telemetry: object({
    channels: list(channelDefinition),
    series: list(object({
      ...stream(object({ timeMs: time, value: observation(number) })),
      channel,
    })),
  }),
};

export const decodeSession = object({ schemaVersion: literal(SCHEMA_VERSION), ...sessionFields });

function utcTimestamp(value: unknown, path: Path): string {
  const result = text(value, path);
  if (!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|\+00:00)$/.test(result)
    || !Number.isFinite(Date.parse(result))) invalid(path, 'range', 'Expected an ISO 8601 UTC timestamp.');
  date(result.slice(0, 10), path);
  return result;
}

function digest(value: unknown, path: Path): string {
  const result = text(value, path);
  if (!/^[a-f0-9]{64}$/.test(result)) invalid(path, 'range', 'Expected a lowercase SHA-256 digest.');
  return result;
}

const historicalDetails = object({
  clockOriginUtc: utcTimestamp,
  clockBasis: text,
  completeness: object({
    classification: choice('partial', 'unavailable'),
    laps: choice('partial', 'unavailable'),
    sectors: literal('unavailable'),
    pits: literal('unavailable'),
    currentTyres: literal('unavailable'),
  }),
  receipts: list(object({
    sourceId: identifier, retrievedAtUtc: utcTimestamp, adapterVersion: text, query: text, responseSha256: digest,
  })),
  eventEvidence: list(object({ eventId: identifier, participantId: nullable(identifier), sourceTimeUtc: utcTimestamp })),
  reports: list(object({
    id: identifier, kind: choice('lap', 'pit', 'stint', 'final-result'), participantId: identifier,
    provenanceId: identifier, sourceTimeUtc: nullable(utcTimestamp),
    details: list(object({ label: text, value: text })),
  })),
  quality: list(object({ id: identifier, count: time, message: text })),
});

export const decodeHistoricalSession = object({
  ...sessionFields,
  schemaVersion: literal(2),
  metadata: object({ name: text, origin: literal('historical'), sourceId: identifier }),
  circuit: object({ id: identifier, name: text, geometry: literalNull, unavailableProvenanceId: identifier }),
  history: historicalDetails,
});

function literalNull(value: unknown, path: Path): null {
  if (value !== null) invalid(path, 'type', 'Schema v2 represents an unavailable circuit with null.');
  return null;
}

export type CanonicalSession = ReturnType<typeof decodeSession>;
export type HistoricalSession = ReturnType<typeof decodeHistoricalSession>;
export type ValidatedSession = CanonicalSession | HistoricalSession;
export type Coverage = ReturnType<typeof coverage>;
export type Interval = ReturnType<typeof interval>;
export type Provenance = ReturnType<typeof provenance>;
export type RaceEvent = ReturnType<typeof event>;
export type TelemetryChannel = ReturnType<typeof channel>;
