import type { Observation, Provenance, CanonicalSession } from '../session/schema.ts';

export type MissingReason =
  | 'position-gap' | 'timing-gap' | 'position-sample' | 'outside-position' | 'ambiguous-distance'
  | 'unsupported-channel' | 'channel-gap' | 'channel-sample' | 'outside-channel' | 'gear-between-samples';

export type Missing = { kind: 'unavailable'; reason: MissingReason; provenanceIds: string[] };

export function missing(reason: MissingReason, ...provenanceIds: string[]): Missing {
  return { kind: 'unavailable', reason, provenanceIds: [...new Set(provenanceIds)] };
}

export type SampleEvidence = {
  timeMs: number;
  value: number | null;
  provenanceId: string;
  classification: Provenance['classification'];
  sourceType: CanonicalSession['sources'][number]['type'];
};

export function evidenceReader(session: CanonicalSession) {
  const sources = new Map(session.sources.map((source) => [source.id, source.type]));
  const provenance = new Map(session.provenance.map((basis) => [basis.id, basis]));
  return (timeMs: number, observation: Observation<number>): SampleEvidence => {
    const basis = provenance.get(observation.provenanceId);
    const sourceType = basis && sources.get(basis.sourceId);
    if (!basis || !sourceType) throw new Error('Validated telemetry has missing provenance.');
    return { timeMs, value: observation.value, provenanceId: basis.id, classification: basis.classification, sourceType };
  };
}

export function lowerBound<T>(items: readonly T[], target: number, key: (item: T) => number) {
  let left = 0, right = items.length;
  while (left < right) {
    const mid = Math.floor((left + right) / 2);
    const item = items[mid];
    if (item !== undefined && key(item) < target) left = mid + 1;
    else right = mid;
  }
  return left;
}
