// Kinesis rules the screens share. Pure: no React, no calls.

export const MIN_RETENTION = 24;
export const MAX_RETENTION = 8760;

// A stream is usable only when ACTIVE: while it is created, changed (resharding, encryption, mode) or deleted the
// emulator refuses further changes with ResourceInUseException, so the screens wait for it instead of failing.
export const isBusy = (status: string | undefined) =>
  status === "CREATING" || status === "UPDATING" || status === "DELETING" || !status;

export function validateStreamName(name: string): string | null {
  if (!name) return "Enter a name";
  if (name.length > 128) return "Use at most 128 characters";
  if (!/^[A-Za-z0-9_.-]+$/.test(name)) return "Letters, digits, hyphens, underscores and dots only";
  return null;
}

export function validateShardCount(v: string): string | null {
  if (!/^\d+$/.test(v.trim())) return "Use a whole number";
  const n = Number(v);
  if (n < 1) return "At least 1 shard";
  if (n > 200) return "At most 200 shards";
  return null;
}

export function validateRetention(v: string): string | null {
  if (!/^\d+$/.test(v.trim())) return "Use a whole number of hours";
  const n = Number(v);
  if (n < MIN_RETENTION || n > MAX_RETENTION) return `Between ${MIN_RETENTION} and ${MAX_RETENTION} hours`;
  return null;
}

// Retention is changed by two different calls: one to raise it, one to lower it.
export const retentionOp = (current: number, wanted: number) =>
  wanted > current ? "IncreaseStreamRetentionPeriod" : "DecreaseStreamRetentionPeriod";

// "24 hours", "7 days", "1 day 6 hours": the number of hours people actually think in.
export function retentionLabel(hours: number): string {
  if (hours < 48) return `${hours} hour${hours === 1 ? "" : "s"}`;
  const d = Math.floor(hours / 24);
  const h = hours % 24;
  return h ? `${d} days ${h} h` : `${d} days`;
}

export const METRICS = [
  "IncomingBytes",
  "IncomingRecords",
  "OutgoingBytes",
  "OutgoingRecords",
  "WriteProvisionedThroughputExceeded",
  "ReadProvisionedThroughputExceeded",
  "IteratorAgeMilliseconds",
] as const;

// The shard-level metrics to turn on and off to go from what a stream has to what is wanted. ALL counts as every metric.
export function metricChanges(have: string[], want: string[]): { enable: string[]; disable: string[] } {
  const expand = (m: string[]) => (m.includes("ALL") ? [...METRICS] : m);
  const h = new Set(expand(have));
  const w = new Set(expand(want));
  return {
    enable: METRICS.filter((m) => w.has(m) && !h.has(m)),
    disable: METRICS.filter((m) => h.has(m) && !w.has(m)),
  };
}

export type Tag = { Key: string; Value?: string };

export function validateTag(key: string, value: string, existing: string[]): string | null {
  if (!key.trim()) return "Enter a key";
  if (key.length > 128) return "A key has at most 128 characters";
  if (value.length > 256) return "A value has at most 256 characters";
  if (existing.includes(key.trim())) return `The tag “${key.trim()}” exists: remove it first to change it`;
  return null;
}

// The summary of a stream as the list shows it.
export type Summary = {
  StreamName?: string;
  StreamARN?: string;
  StreamStatus?: string;
  StreamModeDetails?: { StreamMode?: string };
  RetentionPeriodHours?: number;
  EncryptionType?: string;
  KeyId?: string;
  OpenShardCount?: number;
  ConsumerCount?: number;
  StreamCreationTimestamp?: string | number;
  EnhancedMonitoring?: { ShardLevelMetrics?: string[] }[];
};

export const modeOf = (s: Summary) => (s.StreamModeDetails?.StreamMode === "ON_DEMAND" ? "on-demand" : "provisioned");
export const metricsOf = (s: Summary) => s.EnhancedMonitoring?.flatMap((m) => m.ShardLevelMetrics ?? []) ?? [];

export function validateConsumerName(name: string): string | null {
  if (!name) return "Enter a name";
  if (name.length > 128) return "Use at most 128 characters";
  if (!/^[A-Za-z0-9_.-]+$/.test(name)) return "Letters, digits, hyphens, underscores and dots only";
  return null;
}

// An enhanced fan-out consumer: it has its own read throughput, and is created and deleted over a few seconds.
export type Consumer = {
  ConsumerName?: string;
  ConsumerARN?: string;
  ConsumerStatus?: string;
  ConsumerCreationTimestamp?: string | number;
};
export const consumerBusy = (c: Consumer) => c.ConsumerStatus === "CREATING" || c.ConsumerStatus === "DELETING";

// One call can at most double the open shards or halve them (rounded up).
export const shardLimits = (current: number) => ({ min: Math.ceil(current / 2), max: current * 2 });

export function validateShardTarget(v: string, current: number): string | null {
  if (!/^\d+$/.test(v.trim())) return "Use a whole number";
  const n = Number(v);
  const { min, max } = shardLimits(current);
  if (n === current) return `The stream has ${current} open shard${current === 1 ? "" : "s"} already`;
  if (n > max) return `One change can at most double the shards: up to ${max}`;
  if (n < min) return `One change can at most halve the shards: down to ${min}`;
  return null;
}
