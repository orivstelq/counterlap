import type { CanonicalSession, Coverage, Provenance, RaceEvent } from '../session/schema.ts';

export type EventReference = Pick<RaceEvent, 'id' | 'type' | 'timeMs' | 'sequence' | 'provenanceId'>;
export type EventGap = Coverage['gaps'][number];
export type ClassificationStatus = NonNullable<
  Extract<RaceEvent, { type: 'classification' }>['standings'][number]['status']['value']
>;
export type TyreCompound = NonNullable<CanonicalSession['participants'][number]['startingTyre']['value']>;
export type SourceUnavailableReason = Extract<Provenance, { classification: 'unavailable' }>['reason'];

export type ObservationEvidence =
  | { kind: 'event'; event: EventReference; provenanceId: string }
  | { kind: 'starting-tyre'; participantId: string; provenanceId: string };

type Evidence =
  | ObservationEvidence
  | { kind: 'gap'; gap: EventGap }
  | {
    kind: 'pit-duration';
    classification: 'reconstructed';
    method: 'exit-time-minus-entry-time';
    entry: EventReference;
    exit: EventReference;
    linkProvenanceId: string;
  };

export type Unavailable = {
  value: null;
  reason: SourceUnavailableReason | 'not-observed' | 'coverage-gap' | 'no-active-lap';
  evidence: Evidence | null;
};

export type ReplayValue<T> = { value: T; evidence: Evidence } | Unavailable;

type ClassificationReport = {
  event: EventReference;
  rank: ReplayValue<number>;
  status: ReplayValue<ClassificationStatus>;
};

export type LapRecord = {
  lap: number;
  start: EventReference | null;
  completion: { event: EventReference; durationMs: ReplayValue<number> } | null;
  sectors: { sector: number; end: EventReference; durationMs: ReplayValue<number> }[];
};

export type PitVisit = {
  entry: EventReference | null;
  exit: EventReference | null;
  entryLink: ReplayValue<string> | null;
  durationMs: ReplayValue<number>;
  tyreChange: ReplayValue<TyreCompound | 'unchanged'> | null;
};

type CompletionCount = { observed: number; exact: number | null };

export type ParticipantState = {
  participantId: string;
  classification: {
    rank: ReplayValue<number>;
    status: ReplayValue<ClassificationStatus>;
    latestReport: ClassificationReport | null;
  };
  laps: {
    current: ReplayValue<number>;
    history: LapRecord[];
    latestCompleted: LapRecord | null;
    bestObserved: LapRecord | null;
    completed: CompletionCount;
  };
  pit: {
    status: ReplayValue<'in-pit' | 'out-of-pit'>;
    visits: PitVisit[];
    completed: CompletionCount;
  };
  startingTyre: ReplayValue<TyreCompound>;
  tyre: ReplayValue<TyreCompound>;
};

export type RaceState = {
  sessionId: string;
  origin: CanonicalSession['metadata']['origin'];
  engineVersion: string;
  timeMs: number;
  eventCoverage: { observed: boolean; latestGap: EventGap | null };
  participants: ParticipantState[];
};
