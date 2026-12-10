// Records and shards of a Kinesis stream. Pure: no React, no calls.

export const MAX_RECORD_BYTES = 1024 * 1024; // the emulator reports MaxRecordSizeInKiB 1024
export const MAX_BATCH_RECORDS = 500; // PutRecords
export const MAX_BATCH_BYTES = 5 * 1024 * 1024;
export const MAX_HASH_KEY = (1n << 128n) - 1n;

export type DataFormat = "text" | "json" | "base64";

const utf8 = new TextEncoder();
const strict = new TextDecoder("utf-8", { fatal: true });

export const toBase64 = (bytes: Uint8Array) => {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
};
export const fromBase64 = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

// What is typed in the Data box as the bytes to send (base64), or what is wrong with it.
export function encodeData(text: string, format: DataFormat): { base64: string; bytes: number } | { error: string } {
  let bytes: Uint8Array;
  if (format === "base64") {
    const t = text.replace(/\s+/g, "");
    if (!t) return { error: "Enter the data" };
    if (t.length % 4 !== 0 || !BASE64.test(t)) return { error: "This is not valid base64" };
    bytes = fromBase64(t);
  } else {
    if (!text) return { error: "Enter the data" };
    if (format === "json") {
      try {
        JSON.parse(text);
      } catch (e) {
        return { error: `This is not valid JSON: ${(e as Error).message}` };
      }
    }
    bytes = utf8.encode(text);
  }
  if (bytes.length > MAX_RECORD_BYTES) return { error: "A record is at most 1 MiB" };
  return { base64: toBase64(bytes), bytes: bytes.length };
}

// What a record's bytes are, for showing them: JSON (pretty), text, or binary (shown as base64 and a size).
export type Decoded = { kind: "json" | "text" | "binary"; text: string; bytes: number };
export function decodeData(base64: string): Decoded {
  const bytes = fromBase64(base64);
  try {
    const text = strict.decode(bytes);
    // control characters other than tab and newlines mean it is not text anyone typed
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text)) throw new Error("binary");
    try {
      const v: unknown = JSON.parse(text);
      if (v !== null && typeof v === "object")
        return { kind: "json", text: JSON.stringify(v, null, 2), bytes: bytes.length };
    } catch {
      // plain text
    }
    return { kind: "text", text, bytes: bytes.length };
  } catch {
    return { kind: "binary", text: base64, bytes: bytes.length };
  }
}

export const validatePartitionKey = (k: string): string | null =>
  !k ? "Enter a partition key" : utf8.encode(k).length > 256 ? "A partition key is at most 256 bytes" : null;

export function validateHashKey(v: string): string | null {
  if (!v.trim()) return null; // optional
  if (!/^\d+$/.test(v.trim())) return "Use a whole number";
  return BigInt(v.trim()) > MAX_HASH_KEY ? "At most 340282366920938463463374607431768211455" : null;
}

export function validateCopies(v: string, recordBytes: number): string | null {
  if (!/^\d+$/.test(v.trim())) return "Use a whole number";
  const n = Number(v);
  if (n < 1 || n > MAX_BATCH_RECORDS) return `Between 1 and ${MAX_BATCH_RECORDS}`;
  if (n * recordBytes > MAX_BATCH_BYTES) return "A batch is at most 5 MiB: send fewer copies";
  return null;
}

// The records to send: one PutRecord for a single copy, a PutRecords batch for more. With `spread`, partition keys are
// numbered (key-1, key-2…) so the records land on different shards.
export type PutPlan =
  | { op: "PutRecord"; input: Record<string, unknown> }
  | { op: "PutRecords"; input: { StreamName: string; Records: Record<string, unknown>[] } };

export function putPlan(o: {
  stream: string;
  key: string;
  base64: string;
  copies: number;
  spread: boolean;
  hashKey?: string;
}): PutPlan {
  const data = { $base64: o.base64 };
  const hash = o.hashKey?.trim() ? { ExplicitHashKey: o.hashKey.trim() } : {};
  if (o.copies === 1)
    return { op: "PutRecord", input: { StreamName: o.stream, PartitionKey: o.key, Data: data, ...hash } };
  return {
    op: "PutRecords",
    input: {
      StreamName: o.stream,
      Records: Array.from({ length: o.copies }, (_, i) => ({
        PartitionKey: o.spread ? `${o.key}-${i + 1}` : o.key,
        Data: data,
        ...hash,
      })),
    },
  };
}

// Where to start reading a shard.
export type Start =
  | { type: "TRIM_HORIZON" | "LATEST" }
  | { type: "AT_SEQUENCE_NUMBER" | "AFTER_SEQUENCE_NUMBER"; sequence: string }
  | { type: "AT_TIMESTAMP"; time: string };

export function iteratorInput(
  stream: string,
  shard: string,
  s: Start,
): { input: Record<string, unknown> } | { error: string } {
  const base = { StreamName: stream, ShardId: shard, ShardIteratorType: s.type };
  if (s.type === "AT_SEQUENCE_NUMBER" || s.type === "AFTER_SEQUENCE_NUMBER") {
    if (!/^\d+$/.test(s.sequence.trim())) return { error: "A sequence number is digits only" };
    return { input: { ...base, StartingSequenceNumber: s.sequence.trim() } };
  }
  if (s.type === "AT_TIMESTAMP") {
    const t = new Date(s.time);
    if (!s.time || Number.isNaN(t.getTime())) return { error: "Enter a date and time" };
    return { input: { ...base, Timestamp: t.toISOString() } };
  }
  return { input: base };
}

export function validateLimit(v: string): string | null {
  if (!/^\d+$/.test(v.trim())) return "Use a whole number";
  const n = Number(v);
  return n < 1 || n > 1000 ? "Between 1 and 1000" : null;
}

export type Shard = {
  ShardId: string;
  ParentShardId?: string;
  AdjacentParentShardId?: string;
  HashKeyRange?: { StartingHashKey?: string; EndingHashKey?: string };
  SequenceNumberRange?: { StartingSequenceNumber?: string; EndingSequenceNumber?: string };
};

// A shard that has an ending sequence number is closed: it was split or merged, and only holds what it had.
export const isOpen = (s: Shard) => !s.SequenceNumberRange?.EndingSequenceNumber;

export const childrenOf = (shards: Shard[], id: string) =>
  shards.filter((s) => s.ParentShardId === id || s.AdjacentParentShardId === id).map((s) => s.ShardId);

// The part of the hash key space a shard covers, as a range of percentages: "0% – 50%".
export function hashShare(s: Shard): string {
  const a = s.HashKeyRange?.StartingHashKey;
  const b = s.HashKeyRange?.EndingHashKey;
  if (!a || !b) return "–";
  const pct = (v: bigint) => Number((v * 10000n) / (MAX_HASH_KEY + 1n)) / 100;
  const from = pct(BigInt(a));
  const to = pct(BigInt(b) + 1n);
  return `${from}% – ${to}%`;
}

// Open shards first, in order, then the closed ones.
export const sortShards = (shards: Shard[]) =>
  [...shards].sort((a, b) => Number(isOpen(b)) - Number(isOpen(a)) || a.ShardId.localeCompare(b.ShardId));

// A shard answers only a few reads a second (as on AWS, and the emulator enforces it since after 1.0.1046), so a read
// made while something else is reading the same shard, such as a Lambda trigger, can be refused. Waiting helps.
export const THROTTLE_DELAYS = [300, 700, 1500];
export const THROTTLED_MESSAGE =
  "This shard is being read too often: something else, such as a Lambda trigger, may be reading it as well. Try again in a moment.";

export const isThrottled = (e: unknown) =>
  (e as { awsName?: string } | null)?.awsName === "ProvisionedThroughputExceededException";

export async function retryThrottled<T>(
  call: () => Promise<T>,
  wait: (ms: number) => Promise<unknown> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await call();
    } catch (e) {
      const delay = THROTTLE_DELAYS[attempt];
      if (delay === undefined || !isThrottled(e)) throw e;
      await wait(delay);
    }
  }
}
