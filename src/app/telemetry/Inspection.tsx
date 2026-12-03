import type { TelemetryChannel } from '../../domain/session/schema.ts';
import type { ChannelValue, LapComparison, MissingReason, Trace } from '../../domain/telemetry/compare.ts';
import { CHANNEL_LABELS, deltaText, distanceText, formatValue, UNAVAILABLE_REASON } from './format.ts';
import styles from './Telemetry.module.css';

type Sample = Exclude<ChannelValue, { kind: 'unavailable' }>['samples'][number];

function sources(samples: Sample[]) {
  return samples.map((sample) => sample.timeMs + ' ms · ' + sample.classification + ' · '
    + sample.sourceType + ' · ' + sample.provenanceId).join(' / ');
}

function Value({ channel, data }: { channel: TelemetryChannel; data: ChannelValue | undefined }) {
  if (!data) return <span>Unavailable</span>;
  if (data.kind === 'unavailable') return <span className={styles.missing}>{UNAVAILABLE_REASON[data.reason]}</span>;
  return <>
    <strong>{formatValue(channel, data.value)}</strong>
    <small>{data.kind === 'exact' ? 'Exact alignment' : 'Reconstructed'} · {data.samples.some((sample) =>
      sample.classification === 'modeled') ? 'modeled source' : data.samples.every((sample) =>
      sample.classification === 'recorded') ? 'recorded source' : 'derived source'}</small>
  </>;
}

function Evidence({ data }: { data: ChannelValue | undefined }) {
  if (!data) return <span>Unavailable</span>;
  if (data.kind === 'unavailable') return <span>
    {UNAVAILABLE_REASON[data.reason]}{data.provenanceIds.length > 0 && ' · ' + data.provenanceIds.join(', ')}
  </span>;
  return <>
    <span>Channel · {sources(data.samples)}</span>
    <span>Position · {sources(data.alignment.position)}</span>
    {data.alignment.boundary.length > 0 && <span>Timing · {data.alignment.boundary.map((event) =>
      event.id + ' (' + event.provenanceId + ')').join(', ')}</span>}
  </>;
}

function ranges(spans: { startM: number; endM: number }[]) {
  return spans.map((span) => span.startM === span.endM ? distanceText(span.startM)
    : distanceText(span.startM) + '–' + distanceText(span.endM)).join(', ');
}

function Coverage({ trace, length, discrete, axis }: {
  trace: Trace<ChannelValue> & { available: boolean };
  length: number;
  discrete: boolean;
  axis: number[];
}) {
  if (!trace.available) return <p>Channel unsupported.</p>;
  const reasons = new Map<MissingReason, { startM: number; endM: number }[]>();
  for (const { reason, startM, endM } of trace.unavailable) {
    const spans = reasons.get(reason) ?? [];
    spans.push({ startM, endM });
    reasons.set(reason, spans);
  }
  return <>
    <p>{trace.sourceCount} source points · {trace.exactCount} exact alignments
      {discrete ? ' · Continuous coverage is unavailable' : ' · ' + (100 * trace.continuousM / length).toFixed(1) + '% aligned distance'}</p>
    {discrete ? <p>Source points · {axis.filter((_, index) => trace.values[index]?.kind !== 'unavailable')
      .map(distanceText).join(', ') || 'Unavailable'}</p>
      : <p>Supported spans · {trace.supported.length ? ranges(trace.supported) : 'Unavailable'}</p>}
    {[...reasons].map(([reason, spans]) => <p key={reason}>
      <span className={styles.missing}>{UNAVAILABLE_REASON[reason]}</span> · {ranges(spans)}
    </p>)}
  </>;
}

export function Inspection({ result, cursor }: { result: LapComparison; cursor: number }) {
  const d = result.distances[cursor] ?? 0;
  const delta = result.delta.values[cursor];
  return (
    <section className={styles.panel + ' ' + styles.inspect} aria-labelledby="telemetry-inspection">
      <header className={styles.panelHead}>
        <h2 id="telemetry-inspection">Inspection</h2><strong data-inspection-distance={d}>{distanceText(d)}</strong>
      </header>
      <table className={styles.readings}>
        <thead><tr><th scope="col">Channel</th><th scope="col">A</th><th scope="col">B</th></tr></thead>
        <tbody>
          {result.channels.map((item) => <tr key={item.channel} data-reading={item.channel}>
            <th scope="row">{CHANNEL_LABELS[item.channel].label}</th>
            <td data-side="reference"><Value channel={item.channel} data={item.reference.values[cursor]} /></td>
            <td data-side="comparison"><Value channel={item.channel} data={item.comparison.values[cursor]} /></td>
          </tr>)}
        </tbody>
      </table>
      <div className={styles.deltaReadout}>
        <span>At distance · B − A</span>
        <strong data-reading="delta">{delta?.kind === 'unavailable' ? UNAVAILABLE_REASON[delta.reason]
          : delta ? deltaText(delta.value) : 'Unavailable'}</strong>
        <p>Positive means B took longer to reach this distance.</p>
      </div>
      <p className={styles.coverageNote}>Gaps in traces show where alignment or source samples are unavailable. Gear shows discrete source points.</p>
      <details className={styles.details}>
        <summary>Coverage by channel</summary>
        <p>Continuous percentages measure the union of supported distance spans.</p>
        {result.channels.map(({ channel, reference, comparison }) => (
          <div key={channel} className={styles.evidenceGroup}>
            <h3>{CHANNEL_LABELS[channel].label}</h3>
            <h4>A · Reference</h4><Coverage trace={reference} length={result.lengthM} discrete={channel === 'gear'} axis={result.distances} />
            <h4>B · Comparison</h4><Coverage trace={comparison} length={result.lengthM} discrete={channel === 'gear'} axis={result.distances} />
          </div>
        ))}
        <div className={styles.evidenceGroup}>
          <h3>Time delta</h3>
          <p>{(100 * result.delta.continuousM / result.lengthM).toFixed(1)}% supported distance · {ranges(result.delta.supported) || 'Unavailable'}</p>
        </div>
      </details>
      <details className={styles.details}>
        <summary>Evidence at inspection distance</summary>
        {result.channels.map(({ channel, reference, comparison }) => (
          <div key={channel} className={styles.evidenceGroup}>
            <h3>{CHANNEL_LABELS[channel].label}</h3>
            <h4>A · Reference</h4><Evidence data={reference.values[cursor]} />
            <h4>B · Comparison</h4><Evidence data={comparison.values[cursor]} />
          </div>
        ))}
        <div className={styles.evidenceGroup}>
          <h3>Time delta</h3>
          {delta?.kind === 'unavailable' ? <p>{UNAVAILABLE_REASON[delta.reason]} · {delta.provenanceIds.join(', ')}</p>
            : delta && <>
              <span>A · Position · {sources(delta.reference.position)}</span>
              <span>B · Position · {sources(delta.comparison.position)}</span>
              <span>Lap clocks · {result.reference.start.id} / {result.comparison.start.id}</span>
            </>}
        </div>
      </details>
    </section>
  );
}
