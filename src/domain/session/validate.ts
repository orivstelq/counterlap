import { field, invalid, InvalidSession, readObject } from './decode.ts';
import type { Path, ValidationIssue } from './decode.ts';
import { CHANNEL_UNITS, decodeHistoricalSession, decodeSession, SCHEMA_VERSION } from './schema.ts';
import type { CanonicalSession, Coverage, Interval, Observation, TelemetryChannel, ValidatedSession } from './schema.ts';
import { validateTiming } from './timing.ts';

export type { ValidationIssue } from './decode.ts';
export type { CanonicalSession, Coverage, Interval, Observation, Provenance, RaceEvent, TelemetryChannel, ValidatedSession } from './schema.ts';

export type ValidationResult =
  | { ok: true; session: ValidatedSession }
  | { ok: false; issue: ValidationIssue };

function unique<T>(items: T[], key: (item: T) => string, path: Path, fieldName: string) {
  const index = new Map<string, T>();
  for (const [position, item] of items.entries()) {
    const id = key(item);
    if (index.has(id)) invalid([...path, position, fieldName], 'duplicate', 'Expected a unique value.');
    index.set(id, item);
  }
  return index;
}

function covers(intervals: Interval[], startMs: number, endMs = startMs): boolean {
  let first = 0;
  let last = intervals.length;
  while (first < last) {
    const middle = first + Math.floor((last - first) / 2);
    const interval = intervals[middle];
    if (!interval) return false;
    if (interval.endMs < endMs) first = middle + 1;
    else last = middle;
  }
  const interval = intervals[first];
  return interval !== undefined && interval.startMs <= startMs;
}

function relativeSourceMs(source: string, origin: string): number {
  // Date.parse drops fractional digits beyond milliseconds. Compare the remainders
  // separately so the floor stays exact at millisecond boundaries.
  const remainder = (time: string) => (time.match(/\.(\d+)/)?.[1] ?? '').padEnd(6, '0').slice(3);
  return Date.parse(source) - Date.parse(origin) - (remainder(source) < remainder(origin) ? 1 : 0);
}

function checkIntervals(intervals: Interval[], durationMs: number, path: Path) {
  let previousEnd = -1;
  for (const [index, { startMs, endMs }] of intervals.entries()) {
    if (endMs < startMs || endMs > durationMs) {
      invalid([...path, index, 'endMs'], 'range', 'Interval must be ordered and within session duration.');
    }
    if (startMs <= previousEnd) {
      invalid([...path, index, 'startMs'], 'order', 'Intervals must be ordered and must not overlap.');
    }
    previousEnd = endMs;
  }
}

function circuitLength(geometry: CanonicalSession['circuit']['geometry']): number {
  const path = ['circuit', 'geometry'];
  const { points, sectorEndsM } = geometry;
  const first = points[0];
  const last = points.at(-1);
  if (!first || !last || points.length < 4) {
    invalid([...path, 'points'], 'range', 'A closed course needs at least three vertices and a closing point.');
  }
  if (first.distanceM !== 0) invalid([...path, 'points', 0, 'distanceM'], 'range', 'The first distance must be zero.');
  if (first.xM !== last.xM || first.yM !== last.yM) {
    invalid([...path, 'points', points.length - 1], 'consistency', 'The closing point must match the first coordinates.');
  }

  let firstDirection: { x: number; y: number } | undefined;
  let nonCollinear = false;
  let previous = first;
  for (const [index, point] of points.entries()) {
    if (index === 0) continue;
    const dx = point.xM - previous.xM;
    const dy = point.yM - previous.yM;
    const segment = Math.hypot(dx, dy);
    const distance = point.distanceM - previous.distanceM;
    if (!Number.isFinite(segment) || segment <= 0 || distance <= 0
      || Math.abs(distance - segment) > Math.max(0.01, segment * 1e-6)) {
      invalid([...path, 'points', index, 'distanceM'], 'consistency',
        'Cumulative distance must increase by the length of each nonzero segment.');
    }
    const direction = { x: dx / segment, y: dy / segment };
    firstDirection ??= direction;
    nonCollinear ||= Math.abs(firstDirection.x * direction.y - firstDirection.y * direction.x) > 1e-9;
    previous = point;
  }
  if (!nonCollinear) invalid([...path, 'points'], 'consistency', 'Course vertices cannot all lie on a single line.');

  let previousEnd = 0;
  for (const [index, end] of sectorEndsM.entries()) {
    if (end <= previousEnd || end > last.distanceM) {
      invalid([...path, 'sectorEndsM', index], 'range', 'Sector ends must increase within the course length.');
    }
    previousEnd = end;
  }
  if (sectorEndsM.length > 0 && previousEnd !== last.distanceM) {
    invalid([...path, 'sectorEndsM', sectorEndsM.length - 1], 'consistency', 'The final sector must end at the finish line.');
  }
  return last.distanceM;
}

function validChannelValue(channel: TelemetryChannel, value: number): boolean {
  switch (channel) {
    case 'speed': return value >= 0;
    case 'throttle':
    case 'brake': return value >= 0 && value <= 1;
    case 'gear': return Number.isSafeInteger(value) && value >= -1;
  }
}

function validateRelationships(session: ValidatedSession) {
  const { durationMs, metadata } = session;
  const sources = unique(session.sources, (source) => source.id, ['sources'], 'id');
  const primary = sources.get(metadata.sourceId);
  if (!primary) invalid(['metadata', 'sourceId'], 'reference', 'Primary source must reference a source record.');
  if (primary.type !== metadata.origin) {
    invalid(['metadata', 'origin'], 'consistency', 'Session origin must match its primary source type.');
  }
  for (const [index, source] of session.sources.entries()) {
    if (metadata.origin === 'synthetic' && source.type !== 'synthetic') {
      invalid(['sources', index, 'type'], 'consistency', 'A synthetic session may contain only synthetic sources.');
    }
    if (source.type === 'historical' && source.generator !== null) {
      invalid(['sources', index, 'generator'], 'consistency', 'Historical sources cannot declare a synthetic generator.');
    }
  }

  const provenance = unique(session.provenance, (basis) => basis.id, ['provenance'], 'id');
  for (const [index, basis] of session.provenance.entries()) {
    if (!sources.has(basis.sourceId)) {
      invalid(['provenance', index, 'sourceId'], 'reference', 'Expected a known source identifier.');
    }
    checkIntervals(basis.coverage, durationMs, ['provenance', index, 'coverage']);
  }
  function checkBasis(id: string, path: Path, available: boolean, at?: Interval) {
    const basis = provenance.get(id);
    if (!basis) invalid(path, 'reference', 'Expected a known provenance identifier.');
    if ((basis.classification !== 'unavailable') !== available) {
      invalid(path, 'provenance', available ? 'An available value requires available provenance.' : 'Missing data requires unavailable provenance.');
    }
    if (at && !covers(basis.coverage, at.startMs, at.endMs)) {
      invalid(path, 'provenance', 'Provenance coverage must contain the entire observation or gap.');
    }
  }

  function checkValue<T>(value: Observation<T>, path: Path, timeMs?: number) {
    const at = timeMs === undefined ? undefined : { startMs: timeMs, endMs: timeMs };
    checkBasis(value.provenanceId, [...path, 'provenanceId'], value.value !== null, at);
  }

  function checkCoverage(coverage: Coverage, path: Path) {
    checkIntervals(coverage.observed, durationMs, [...path, 'observed']);
    checkIntervals(coverage.gaps, durationMs, [...path, 'gaps']);
    const segments = coverage.observed.map((interval, index) => ({ interval, path: [...path, 'observed', index] }));
    for (const [index, gap] of coverage.gaps.entries()) {
      const gapPath = [...path, 'gaps', index];
      checkBasis(gap.provenanceId, [...gapPath, 'provenanceId'], false, gap);
      segments.push({ interval: gap, path: gapPath });
    }
    segments.sort((left, right) => left.interval.startMs - right.interval.startMs);
    let end = -1;
    for (const segment of segments) {
      if (segment.interval.startMs - 1 !== end) {
        invalid([...segment.path, 'startMs'], 'coverage', 'Observed intervals and gaps must partition the session without overlaps or holes.');
      }
      end = segment.interval.endMs;
    }
    if (end !== durationMs) invalid(path, 'coverage', 'Coverage must extend through the end of the session.');
  }

  const geometry = session.circuit.geometry;
  const lengthM = geometry ? circuitLength(geometry) : 0;
  if (session.schemaVersion === 2) {
    checkBasis(session.circuit.unavailableProvenanceId, ['circuit', 'unavailableProvenanceId'], false);
    if (session.positions.length) invalid(['positions'], 'consistency', 'Position series require circuit geometry.');
  } else {
    checkBasis(session.circuit.geometry.provenanceId, ['circuit', 'geometry', 'provenanceId'], true);
  }

  const participants = unique(session.participants, (p) => p.id, ['participants'], 'id');
  if (participants.size === 0) invalid(['participants'], 'range', 'A session must have at least one participant.');
  for (const [index, participant] of session.participants.entries()) {
    checkValue(participant.startingTyre, ['participants', index, 'startingTyre']);
  }
  function checkParticipant(id: string, path: Path) {
    if (!participants.has(id)) invalid(path, 'reference', 'Expected a known participant identifier.');
  }

  const { coverage, entries } = session.events;
  checkCoverage(coverage, ['events', 'coverage']);
  const events = unique(entries, (event) => event.id, ['events', 'entries'], 'id');
  let lastTime = -1;
  let lastSequence = -1;

  for (const [index, event] of entries.entries()) {
    const path = ['events', 'entries', index];
    const time = event.timeMs;
    if (time > durationMs) invalid([...path, 'timeMs'], 'range', 'Event time exceeds session duration.');
    if (time < lastTime) invalid([...path, 'timeMs'], 'order', 'Event times must be ordered.');
    const expectedSequence = time === lastTime ? lastSequence + 1 : 0;
    if (event.sequence !== expectedSequence) {
      invalid([...path, 'sequence'], 'order', 'Expected sequence ' + expectedSequence + ' at this timestamp.');
    }
    lastTime = time;
    lastSequence = event.sequence;
    if (!covers(coverage.observed, time)) invalid([...path, 'timeMs'], 'coverage', 'Events must occur in observed coverage.');
    checkBasis(event.provenanceId, [...path, 'provenanceId'], true, { startMs: time, endMs: time });
    if (session.schemaVersion === 2 && (event.type === 'pit-entry' || event.type === 'pit-exit' || event.type === 'sector-end')) {
      invalid([...path, 'type'], 'consistency', 'Schema v2 declares sector and pit events unavailable.');
    }

    if (event.type === 'classification') {
      if (event.standings.length !== participants.size) {
        invalid([...path, 'standings'], 'consistency', 'A snapshot must include one row per participant, including unavailable rows.');
      }
      unique(event.standings, (row) => row.participantId, [...path, 'standings'], 'participantId');
      const ranks = new Set<number>();
      for (const [rowIndex, row] of event.standings.entries()) {
        const rowPath = [...path, 'standings', rowIndex];
        checkParticipant(row.participantId, [...rowPath, 'participantId']);
        checkValue(row.rank, [...rowPath, 'rank'], time);
        checkValue(row.status, [...rowPath, 'status'], time);
        const rank = row.rank.value;
        if (rank !== null) {
          const rankPath = [...rowPath, 'rank', 'value'];
          if (rank > participants.size) invalid(rankPath, 'range', 'Rank exceeds the participant count.');
          if (ranks.has(rank)) invalid(rankPath, 'duplicate', 'Known ranks must be unique within a snapshot.');
          ranks.add(rank);
        }
      }
    } else {
      checkParticipant(event.participantId, [...path, 'participantId']);
      if ('durationMs' in event) checkValue(event.durationMs, [...path, 'durationMs'], time);
      if (event.type === 'pit-exit') {
        checkValue(event.entryEventId, [...path, 'entryEventId'], time);
        checkValue(event.tyreChange, [...path, 'tyreChange'], time);
      }
    }
  }
  validateTiming(entries, geometry?.sectorEndsM.length ?? 0, coverage, session.schemaVersion === 2);

  function checkSamples<T>(
    series: { participantId: string; coverage: Coverage; samples: T[] },
    read: (sample: T) => { timeMs: number; observation: Observation<number> },
    valueField: string, accepts: (value: number) => boolean, path: Path,
  ) {
    checkParticipant(series.participantId, [...path, 'participantId']);
    checkCoverage(series.coverage, [...path, 'coverage']);
    let previous = -1;
    for (const [index, sample] of series.samples.entries()) {
      const { timeMs, observation } = read(sample);
      const samplePath = [...path, 'samples', index];
      if (timeMs > durationMs) invalid([...samplePath, 'timeMs'], 'range', 'Sample time exceeds session duration.');
      if (timeMs <= previous) invalid([...samplePath, 'timeMs'], 'order', 'Sample times must increase within a series.');
      previous = timeMs;
      if (!covers(series.coverage.observed, timeMs)) {
        invalid([...samplePath, 'timeMs'], 'coverage', 'Samples must occur in observed coverage. Declare missing windows as gaps.');
      }
      checkValue(observation, [...samplePath, valueField], timeMs);
      if (observation.value !== null && !accepts(observation.value)) {
        invalid([...samplePath, valueField, 'value'], 'range', 'Value is outside the range for this series.');
      }
    }
  }

  unique(session.positions, (series) => series.participantId, ['positions'], 'participantId');
  for (const [index, series] of session.positions.entries()) {
    checkSamples(series, (sample) => ({ timeMs: sample.timeMs, observation: sample.distanceM }),
      'distanceM', (value) => value >= 0 && value <= lengthM, ['positions', index]);
  }
  if (session.schemaVersion === 1 && session.positions.length !== participants.size) {
    invalid(['positions'], 'consistency', 'Expected a position series for every participant. Declare gaps for missing tracks.');
  }

  const { channels, series } = session.telemetry;
  const declared = unique(channels, (channel) => channel.id, ['telemetry', 'channels'], 'id');
  for (const [index, definition] of channels.entries()) {
    const expected = CHANNEL_UNITS[definition.id];
    if (definition.unit !== expected) {
      invalid(['telemetry', 'channels', index, 'unit'], 'consistency', 'Expected canonical unit ' + expected + '.');
    }
  }
  unique(series, (item) => item.participantId + ':' + item.channel, ['telemetry', 'series'], 'channel');
  for (const [index, item] of series.entries()) {
    const path = ['telemetry', 'series', index];
    if (!declared.has(item.channel)) invalid([...path, 'channel'], 'reference', 'Expected a declared telemetry channel.');
    checkSamples(item, (sample) => ({ timeMs: sample.timeMs, observation: sample.value }),
      'value', (value) => validChannelValue(item.channel, value), path);
  }
  if (series.length !== participants.size * channels.length) {
    invalid(['telemetry', 'series'], 'consistency', 'Expected one series per participant and declared channel. Declare gaps for missing channels.');
  }
  if (session.schemaVersion === 2) {
    const { history } = session;
    const milliseconds = coverage.observed.reduce((sum, item) => sum + item.endMs - item.startMs + 1, 0);
    if (milliseconds !== new Set(entries.map((event) => event.timeMs)).size) {
      invalid(['events', 'coverage', 'observed'], 'coverage', 'Partial event coverage may only contain event timestamp buckets.');
    }
    unique(history.quality, (item) => item.id, ['history', 'quality'], 'id');
    unique(history.reports, (item) => item.id, ['history', 'reports'], 'id');
    unique(history.receipts, (item) => item.sourceId + ':' + item.query, ['history', 'receipts'], 'query');
    for (const [index, receipt] of history.receipts.entries()) {
      if (!sources.has(receipt.sourceId)) invalid(['history', 'receipts', index, 'sourceId'], 'reference', 'Expected a known source identifier.');
    }
    for (const [index, report] of history.reports.entries()) {
      const path = ['history', 'reports', index];
      checkParticipant(report.participantId, [...path, 'participantId']);
      checkBasis(report.provenanceId, [...path, 'provenanceId'], true);
    }
    unique(history.eventEvidence, (item) => item.eventId + ':' + (item.participantId ?? ''), ['history', 'eventEvidence'], 'eventId');
    const completionReferences = new Map<string, number>();
    for (const [index, reference] of history.eventEvidence.entries()) {
      const path = ['history', 'eventEvidence', index];
      const event = events.get(reference.eventId);
      if (!event) invalid([...path, 'eventId'], 'reference', 'Expected a known event identifier.');
      if (reference.participantId !== null) checkParticipant(reference.participantId, [...path, 'participantId']);
      if (event.type === 'classification' ? reference.participantId === null : reference.participantId !== event.participantId) {
        invalid([...path, 'participantId'], 'consistency', 'Source timestamp must identify the event participant.');
      }
      const relativeMs = relativeSourceMs(reference.sourceTimeUtc, history.clockOriginUtc);
      if (relativeMs < 0 || relativeMs > durationMs
        || (event.type === 'lap-end' ? relativeMs > event.timeMs : relativeMs !== event.timeMs)) {
        invalid([...path, 'sourceTimeUtc'], 'consistency', 'Source time does not support the event timestamp.');
      }
      if (event.type === 'lap-end') completionReferences.set(event.id, relativeMs);
    }
    const standaloneStarts = new Set(entries.flatMap((event) => event.type === 'lap-start'
      ? [event.participantId + ':' + event.lap] : []));
    for (const [index, event] of entries.entries()) {
      if (event.type !== 'lap-end' || standaloneStarts.has(event.participantId + ':' + event.lap)) continue;
      const start = completionReferences.get(event.id);
      if (start === undefined || event.durationMs.value === null || start + event.durationMs.value !== event.timeMs
        || provenance.get(event.provenanceId)?.classification !== 'reconstructed') {
        invalid(['events', 'entries', index], 'consistency',
          'A historical completion without a standalone start requires reconstructed clock evidence and a matching reported duration.');
      }
    }
    for (const [family, supported] of [
      ['classification', entries.some(({ type }) => type === 'classification')],
      ['laps', entries.some(({ type }) => type === 'lap-start' || type === 'lap-end')],
    ] as const) {
      if ((history.completeness[family] === 'partial') !== supported) {
        invalid(['history', 'completeness', family], 'consistency', 'Event family availability must match its observations.');
      }
    }
  }
}

export function validateSession(input: unknown): ValidationResult {
  try {
    const version = field(readObject(input, []), 'schemaVersion', []);
    if (typeof version !== 'number') invalid(['schemaVersion'], 'type', 'Expected an integer schema version.');
    if (!Number.isSafeInteger(version)) invalid(['schemaVersion'], 'range', 'Expected a safe integer schema version.');
    if (version !== SCHEMA_VERSION && version !== 2) {
      invalid(['schemaVersion'], 'unsupported-version', 'Supported schema versions are 1 and 2.');
    }
    const session = version === SCHEMA_VERSION ? decodeSession(input, []) : decodeHistoricalSession(input, []);
    validateRelationships(session);
    return { ok: true, session };
  } catch (error) {
    if (error instanceof InvalidSession) return { ok: false, issue: error.issue };
    throw error;
  }
}
