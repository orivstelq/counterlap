import type { TelemetryChannel } from '../../domain/session/schema.ts';
import type { MissingReason } from '../../domain/telemetry/compare.ts';

export const CHANNEL_LABELS: Record<TelemetryChannel, { label: string; unit: string }> = {
  speed: { label: 'Speed', unit: 'km/h' },
  throttle: { label: 'Throttle', unit: '%' },
  brake: { label: 'Brake', unit: '%' },
  gear: { label: 'Gear', unit: 'ordinal' },
};

export const UNAVAILABLE_REASON: Record<MissingReason, string> = {
  'position-gap': 'Position coverage gap',
  'timing-gap': 'Timing coverage gap',
  'position-sample': 'Unavailable position sample',
  'outside-position': 'Outside supported positions',
  'ambiguous-distance': 'Ambiguous distance',
  'unsupported-channel': 'Channel unsupported',
  'channel-gap': 'Channel coverage gap',
  'channel-sample': 'Unavailable channel sample',
  'outside-channel': 'Outside lap’s channel samples',
  'gear-between-samples': 'Between gear samples',
};

export function displayValue(channel: TelemetryChannel | 'delta', value: number) {
  if (channel === 'speed') return value * 3.6;
  if (channel === 'throttle' || channel === 'brake') return value * 100;
  if (channel === 'delta') return value / 1000;
  return value;
}

export function formatValue(channel: TelemetryChannel, value: number) {
  if (channel === 'gear') return value === 0 ? 'N (0)' : value === -1 ? 'R (−1)' : String(value);
  return displayValue(channel, value).toFixed(1) + ' ' + CHANNEL_LABELS[channel].unit;
}

export function deltaText(ms: number) {
  const seconds = Math.abs(ms / 1000).toFixed(3);
  return (ms > 0 ? '+' : ms < 0 ? '−' : '') + seconds + ' s';
}

export function distanceText(value: number) {
  return value.toFixed(3).replace(/\.?0+$/, '') + ' m';
}
