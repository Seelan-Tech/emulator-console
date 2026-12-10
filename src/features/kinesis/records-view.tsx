"use client";
import { useState } from "react";
import { toast } from "sonner";

import { CopyButton, Spinner } from "@/components/common";
import { useTarget } from "@/components/target-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { callOp, useRunOp } from "@/lib/aws-client";

import {
  type DataFormat,
  decodeData,
  encodeData,
  isOpen,
  isThrottled,
  iteratorInput,
  putPlan,
  retryThrottled,
  type Start,
  THROTTLED_MESSAGE,
  validateCopies,
  validateHashKey,
  validateLimit,
  validatePartitionKey,
} from "./records";
import { useShards } from "./shards-view";

type Rec = {
  SequenceNumber?: string;
  ApproximateArrivalTimestamp?: string;
  PartitionKey?: string;
  Data?: { $base64?: string } | string;
};
type Page = { records: Rec[]; next?: string; behind?: number; shard: string };

export function RecordsView({ stream, disabled }: { stream: string; disabled: boolean }) {
  return (
    <div className="grid gap-6">
      <PutRecords stream={stream} disabled={disabled} />
      <ReadRecords stream={stream} />
    </div>
  );
}

const Section = ({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) => (
  <section aria-label={title} className="grid gap-3 rounded-lg border bg-card p-4">
    <div>
      <h2 className="text-sm font-semibold">{title}</h2>
      <p className="text-xs text-muted-foreground">{hint}</p>
    </div>
    {children}
  </section>
);

function PutRecords({ stream, disabled }: { stream: string; disabled: boolean }) {
  const runOp = useRunOp();
  const [key, setKey] = useState("");
  const [format, setFormat] = useState<DataFormat>("text");
  const [data, setData] = useState("");
  const [copies, setCopies] = useState("1");
  const [spread, setSpread] = useState(false);
  const [hashKey, setHashKey] = useState("");
  const [busy, setBusy] = useState(false);

  const encoded = data ? encodeData(data, format) : null;
  const dataError = encoded && "error" in encoded ? encoded.error : null;
  const keyError = key ? validatePartitionKey(key) : null;
  const copiesError = encoded && "bytes" in encoded ? validateCopies(copies, encoded.bytes) : validateCopies(copies, 0);
  const hashError = validateHashKey(hashKey);
  const ready = !!key && !!encoded && !dataError && !keyError && !copiesError && !hashError;

  async function put() {
    if (!encoded || "error" in encoded) return;
    const n = Number(copies);
    const plan = putPlan({ stream, key, base64: encoded.base64, copies: n, spread, hashKey });
    setBusy(true);
    try {
      if (plan.op === "PutRecord") {
        const r = await runOp<{ ShardId?: string; SequenceNumber?: string }>("kinesis", "PutRecord", plan.input);
        toast.success(`Put 1 record on ${r.ShardId} (sequence ${r.SequenceNumber})`);
      } else {
        const r = await runOp<{ FailedRecordCount?: number; Records?: { ErrorMessage?: string }[] }>(
          "kinesis",
          "PutRecords",
          plan.input,
        );
        const failed = r.FailedRecordCount ?? 0;
        if (failed) {
          const why = r.Records?.find((x) => x.ErrorMessage)?.ErrorMessage;
          toast.error(`${failed} of ${n} records failed${why ? `: ${why}` : ""}`);
        } else toast.success(`Put ${n} records`);
      }
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const many = Number(copies) > 1;
  return (
    <Section title="Put records" hint="Write a record, or the same record many times to fill a stream.">
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void put();
        }}
      >
        <div className="grid gap-3 sm:grid-cols-[1fr_10rem]">
          <div className="grid gap-1.5">
            <Label htmlFor="k-pkey">Partition key</Label>
            <Input id="k-pkey" value={key} onChange={(e) => setKey(e.target.value)} aria-invalid={!!keyError} />
            {keyError && <p className="text-xs text-destructive">{keyError}</p>}
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="k-format">Data is</Label>
            <Select id="k-format" value={format} onChange={(e) => setFormat(e.target.value as DataFormat)}>
              <option value="text">Text</option>
              <option value="json">JSON</option>
              <option value="base64">Base64</option>
            </Select>
          </div>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="k-data">Data</Label>
          <Textarea
            id="k-data"
            className="min-h-24 font-mono text-xs"
            value={data}
            onChange={(e) => setData(e.target.value)}
            aria-invalid={!!dataError}
          />
          {dataError && <p className="text-xs text-destructive">{dataError}</p>}
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="k-copies">Copies</Label>
            <Input
              id="k-copies"
              className="w-24"
              inputMode="numeric"
              value={copies}
              onChange={(e) => setCopies(e.target.value)}
              aria-invalid={!!copiesError}
            />
          </div>
          {many && (
            <label className="flex items-center gap-2 pb-2 text-sm">
              <Checkbox
                checked={spread}
                onCheckedChange={(v) => setSpread(v === true)}
                aria-label="Number the partition keys"
              />
              Number the partition keys (spreads them over the shards)
            </label>
          )}
          <div className="grid gap-1.5">
            <Label htmlFor="k-hash">Explicit hash key (optional)</Label>
            <Input
              id="k-hash"
              className="w-72"
              inputMode="numeric"
              value={hashKey}
              onChange={(e) => setHashKey(e.target.value)}
              aria-invalid={!!hashError}
            />
          </div>
        </div>
        {(copiesError || hashError) && <p className="text-xs text-destructive">{copiesError ?? hashError}</p>}
        <div>
          <Button disabled={!ready || busy || disabled}>
            {busy && <Spinner />} {many ? `Put ${copies} records` : "Put record"}
          </Button>
        </div>
      </form>
    </Section>
  );
}

const STARTS = [
  ["TRIM_HORIZON", "Oldest record"],
  ["LATEST", "Latest (only new records)"],
  ["AT_SEQUENCE_NUMBER", "At a sequence number"],
  ["AFTER_SEQUENCE_NUMBER", "After a sequence number"],
  ["AT_TIMESTAMP", "At a time"],
] as const;

function ReadRecords({ stream }: { stream: string }) {
  const { tid, region } = useTarget();
  const shards = useShards(stream);
  const list = shards.data ?? [];
  const [shard, setShard] = useState("");
  const chosen = shard || list.find(isOpen)?.ShardId || list[0]?.ShardId || "";
  const [type, setType] = useState<(typeof STARTS)[number][0]>("TRIM_HORIZON");
  const [sequence, setSequence] = useState("");
  const [time, setTime] = useState("");
  const [limit, setLimit] = useState("10");
  const [view, setView] = useState<"decoded" | "base64">("decoded");
  const [page, setPage] = useState<Page | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const limitError = validateLimit(limit);

  const start: Start =
    type === "AT_SEQUENCE_NUMBER" || type === "AFTER_SEQUENCE_NUMBER"
      ? { type, sequence }
      : type === "AT_TIMESTAMP"
        ? { type, time }
        : { type };

  // Reads are calls like any other, but never recorded: reading does not change the stream.
  async function getRecords(iterator: string, shardId: string) {
    const r = await retryThrottled(() =>
      callOp<{ Records?: Rec[]; NextShardIterator?: string; MillisBehindLatest?: number }>(
        tid,
        "kinesis",
        "GetRecords",
        { ShardIterator: iterator, Limit: Number(limit) },
        region,
        { bytes: "base64" },
      ),
    );
    setPage({ records: r.Records ?? [], next: r.NextShardIterator, behind: r.MillisBehindLatest, shard: shardId });
  }

  async function read() {
    const it = iteratorInput(stream, chosen, start);
    if ("error" in it) return setError(it.error);
    setBusy(true);
    setError(null);
    try {
      const { ShardIterator } = await retryThrottled(() =>
        callOp<{ ShardIterator?: string }>(tid, "kinesis", "GetShardIterator", it.input, region),
      );
      if (!ShardIterator) throw new Error("The emulator returned no shard iterator");
      await getRecords(ShardIterator, chosen);
    } catch (e) {
      setError(isThrottled(e) ? THROTTLED_MESSAGE : (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function next() {
    if (!page?.next) return;
    setBusy(true);
    setError(null);
    try {
      await getRecords(page.next, page.shard);
    } catch (e) {
      setError(
        /expired/i.test((e as Error).message)
          ? "The iterator expired (they last 5 minutes). Read again from where you want to start."
          : isThrottled(e)
            ? THROTTLED_MESSAGE
            : (e as Error).message,
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section
      title="Read records"
      hint="Reading does not use the records up: they stay until the retention ends, so you can read them again."
    >
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void read();
        }}
      >
        <div className="grid gap-1.5">
          <Label htmlFor="k-shard">Shard</Label>
          <Select id="k-shard" value={chosen} onChange={(e) => setShard(e.target.value)}>
            {list.map((s) => (
              <option key={s.ShardId} value={s.ShardId}>
                {s.ShardId}
                {isOpen(s) ? "" : " (closed)"}
              </option>
            ))}
          </Select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="k-start">Start at</Label>
          <Select id="k-start" value={type} onChange={(e) => setType(e.target.value as typeof type)}>
            {STARTS.map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </Select>
        </div>
        {(type === "AT_SEQUENCE_NUMBER" || type === "AFTER_SEQUENCE_NUMBER") && (
          <div className="grid gap-1.5">
            <Label htmlFor="k-seq">Sequence number</Label>
            <Input
              id="k-seq"
              className="w-72 font-mono text-xs"
              value={sequence}
              onChange={(e) => setSequence(e.target.value)}
            />
          </div>
        )}
        {type === "AT_TIMESTAMP" && (
          <div className="grid gap-1.5">
            <Label htmlFor="k-time">Date and time</Label>
            <Input id="k-time" type="datetime-local" value={time} onChange={(e) => setTime(e.target.value)} />
          </div>
        )}
        <div className="grid gap-1.5">
          <Label htmlFor="k-limit">Records</Label>
          <Input
            id="k-limit"
            className="w-24"
            inputMode="numeric"
            value={limit}
            onChange={(e) => setLimit(e.target.value)}
            aria-invalid={!!limitError}
          />
        </div>
        <Button disabled={!chosen || !!limitError || busy}>{busy && <Spinner />} Read</Button>
        {limitError && <p className="text-xs text-destructive">{limitError}</p>}
      </form>

      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}

      {page && (
        <div className="grid gap-3" data-testid="records">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm" role="status">
              {page.records.length === 0
                ? "No records in this range."
                : `${page.records.length} record${page.records.length === 1 ? "" : "s"} from ${page.shard}.`}{" "}
              {page.behind !== undefined && (
                <span className="text-muted-foreground">
                  {page.behind === 0 ? "That is the end for now." : `${page.behind} ms behind the newest.`}
                </span>
              )}
            </p>
            <div className="flex items-center gap-2">
              <Label htmlFor="k-view" className="text-xs text-muted-foreground">
                Show data as
              </Label>
              <Select
                id="k-view"
                className="w-32"
                value={view}
                onChange={(e) => setView(e.target.value as typeof view)}
              >
                <option value="decoded">Decoded</option>
                <option value="base64">Base64</option>
              </Select>
              <Button variant="outline" disabled={!page.next || busy} onClick={next}>
                {busy && <Spinner />} Next {limit}
              </Button>
            </div>
          </div>
          <ul className="grid gap-2">
            {page.records.map((r) => (
              <RecordCard key={r.SequenceNumber} r={r} view={view} />
            ))}
          </ul>
        </div>
      )}
    </Section>
  );
}

const SHOWN = 10_000;

function RecordCard({ r, view }: { r: Rec; view: "decoded" | "base64" }) {
  const b64 = typeof r.Data === "object" ? (r.Data?.$base64 ?? "") : "";
  const d = decodeData(b64);
  const text = view === "base64" || d.kind === "binary" ? b64 : d.text;
  const shown = text.length > SHOWN ? text.slice(0, SHOWN) : text;
  return (
    <li className="rounded-md border p-3 text-xs" data-testid="record">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground">
        <span className="flex items-center font-mono">
          {r.SequenceNumber}
          {r.SequenceNumber && <CopyButton value={r.SequenceNumber} label="Copy sequence number" />}
        </span>
        <span>
          key <code className="rounded bg-muted px-1 text-foreground">{r.PartitionKey}</code>
        </span>
        {r.ApproximateArrivalTimestamp && <span>{new Date(r.ApproximateArrivalTimestamp).toLocaleString()}</span>}
        <span>{d.bytes} bytes</span>
        {d.kind === "binary" && <Badge variant="outline">binary, shown as base64</Badge>}
      </div>
      <div className="mt-2 flex items-start gap-1">
        <pre data-testid="record-data" className="min-w-0 flex-1 font-mono break-all whitespace-pre-wrap">
          {shown}
        </pre>
        <CopyButton value={text} label="Copy data" />
      </div>
      {text.length > SHOWN && (
        <p className="mt-1 text-muted-foreground">
          The first {SHOWN.toLocaleString()} of {text.length.toLocaleString()} characters are shown; copy has all of it.
        </p>
      )}
    </li>
  );
}
