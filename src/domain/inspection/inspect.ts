import { CHANNEL_UNITS } from '../session/schema.ts';
import type { Coverage, Interval, Observation, Provenance, ValidatedSession } from '../session/schema.ts';

export const EVIDENCE_PAGE_SIZE = 20;
export const EVIDENCE_CLASSES = ['recorded', 'reconstructed', 'modeled', 'unavailable'] as const;

export function intervalSize(intervals: readonly Interval[]) {
  const ordered = [...intervals].sort((a, b) => a.startMs - b.startMs);
  let end = -1;
  let count = 0;
  for (const interval of ordered) {
    count += Math.max(0, interval.endMs - Math.max(end + 1, interval.startMs) + 1);
    end = Math.max(end, interval.endMs);
  }
  return count;
}

export function temporalCoverage(coverage: Coverage, durationMs: number) {
  return { observedMs: intervalSize(coverage.observed), clockMs: durationMs + 1 };
}

type EvidenceRow = {
  id: string;
  participantId: string | null;
  stream: string;
  field: string;
  value: string | number | null;
  timeMs: number | null;
  provenanceId: string;
  sourceTimeUtc?: string;
  details?: readonly { label: string; value: string }[];
};

type EvidenceFilter = {
  participantId?: string;
  stream?: string;
  classification?: Provenance['classification'];
  query?: string;
  fromMs?: number;
};

export function createInspection(session: ValidatedSession) {
  const provenance = new Map(session.provenance.map((basis) => [basis.id, basis]));
  const sources = new Map(session.sources.map((source) => [source.id, source]));
  const eventTimes = new Map(session.schemaVersion === 2
    ? session.history.eventEvidence.map((item) => [item.eventId + ':' + (item.participantId ?? ''), item.sourceTimeUtc]) : []);

  function resolve(id: string) {
    const basis = provenance.get(id);
    return basis ? { basis, source: sources.get(basis.sourceId) } : undefined;
  }

  function* evidence(): Generator<EvidenceRow> {
    const historical = session.schemaVersion === 2;
    function value(id: string, participantId: string | null, stream: string,
      field: string, timeMs: number | null, observation: Observation<number | string>): EvidenceRow {
      return { id: stream + ':' + id, participantId, stream, field, timeMs, ...observation };
    }
    yield value('geometry', null, 'session', 'Metric centreline', null, historical
      ? { value: null, provenanceId: session.circuit.unavailableProvenanceId }
      : { value: (session.circuit.geometry.points.at(-1)?.distanceM ?? 0) + ' m', provenanceId: session.circuit.geometry.provenanceId });
    for (const person of session.participants) {
      yield value(person.id + ':tyre', person.id, 'session', 'Starting tyre', null, person.startingTyre);
    }
    for (const event of session.events.entries) {
      const id = event.id;
      const participantId = 'participantId' in event ? event.participantId : null;
      const sourceTimeUtc = eventTimes.get(id + ':' + (participantId ?? ''));
      yield { id: 'events:' + id, participantId, stream: 'events', field: event.type, timeMs: event.timeMs,
        value: 'lap' in event ? 'Lap ' + event.lap : event.type, provenanceId: event.provenanceId,
        ...(sourceTimeUtc ? { sourceTimeUtc } : {}) };
      if (event.type === 'classification') {
        for (const row of event.standings) {
          const utc = eventTimes.get(id + ':' + row.participantId);
          const prefix = id + ':' + row.participantId;
          yield { ...value(prefix + ':rank', row.participantId, 'events', 'Rank', event.timeMs, row.rank), ...(utc ? { sourceTimeUtc: utc } : {}) };
          yield value(prefix + ':status', row.participantId, 'events', 'Status', event.timeMs, row.status);
        }
      }
      if ('durationMs' in event) yield value(id + ':duration', participantId, 'events', 'Reported duration (ms)', event.timeMs, event.durationMs);
      if (event.type === 'pit-exit') {
        yield value(id + ':entry', participantId, 'events', 'Pit entry reference', event.timeMs, event.entryEventId);
        yield value(id + ':tyre', participantId, 'events', 'Tyre change', event.timeMs, event.tyreChange);
      }
    }
    for (const series of session.positions) {
      for (const sample of series.samples) yield value(series.participantId + ':' + sample.timeMs,
        series.participantId, 'positions', 'Centreline distance (m)', sample.timeMs, sample.distanceM);
    }
    for (const series of session.telemetry.series) {
      for (const sample of series.samples) yield value(series.participantId + ':' + sample.timeMs,
        series.participantId, series.channel, series.channel + ' (' + CHANNEL_UNITS[series.channel] + ')', sample.timeMs, sample.value);
    }
    if (historical) {
      for (const report of session.history.reports) yield {
        id: 'reports:' + report.id, participantId: report.participantId, stream: 'reports', field: report.kind,
        value: 'Source report', timeMs: null, provenanceId: report.provenanceId, details: report.details,
        ...(report.sourceTimeUtc ? { sourceTimeUtc: report.sourceTimeUtc } : {}),
      };
    }
  }

  const eventCounts = new Map<string, number>();
  for (const event of session.events.entries) eventCounts.set(event.type, (eventCounts.get(event.type) ?? 0) + 1);
  const observationCounts = { recorded: 0, reconstructed: 0, modeled: 0, unavailable: 0 };
  for (const row of evidence()) {
    const basis = provenance.get(row.provenanceId);
    if (basis) observationCounts[basis.classification]++;
  }
  const streams = [
    { id: 'events', label: 'Event timeline', participantId: null, count: session.events.entries.length, coverage: session.events.coverage },
    ...session.positions.map((series) => ({
      id: 'positions', label: 'Centreline positions', participantId: series.participantId, count: series.samples.length, coverage: series.coverage,
    })),
    ...session.telemetry.series.map((series) => ({
      id: series.channel, label: series.channel + ' (' + CHANNEL_UNITS[series.channel] + ')', participantId: series.participantId,
      count: series.samples.length, coverage: series.coverage,
    })),
  ];

  function page(filter: EvidenceFilter, index: number) {
    const offset = Math.max(0, Math.trunc(index)) * EVIDENCE_PAGE_SIZE;
    const query = filter.query?.trim().toLowerCase();
    let total = 0;
    const rows: EvidenceRow[] = [];
    for (const row of evidence()) {
      if (filter.participantId && row.participantId !== filter.participantId) continue;
      if (filter.stream && row.stream !== filter.stream) continue;
      if (filter.fromMs !== undefined && (row.timeMs === null || row.timeMs < filter.fromMs)) continue;
      if (filter.classification && provenance.get(row.provenanceId)?.classification !== filter.classification) continue;
      if (query && ![row.id, row.field, row.provenanceId, row.value].some((item) => String(item).toLowerCase().includes(query))) continue;
      if (total >= offset && rows.length < EVIDENCE_PAGE_SIZE) rows.push(row);
      total++;
    }
    return { rows, total };
  }

  return { resolve, page, eventCounts, observationCounts, streams };
}

export type Inspection = ReturnType<typeof createInspection>;
