"use client";
import { Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { CopyButton, PageHeader, Spinner } from "@/components/common";
import { useTarget } from "@/components/target-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input, Label, Select } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useMutateOp, useOp, useRunOp } from "@/lib/aws-client";

import { ConsumersView, useConsumers } from "./consumers-view";
import {
  isBusy,
  metricChanges,
  METRICS,
  metricsOf,
  modeOf,
  retentionLabel,
  retentionOp,
  type Summary,
  type Tag,
  validateRetention,
  validateShardTarget,
  validateTag,
} from "./logic";
import { RecordsView } from "./records-view";
import { ShardsView, useShards } from "./shards-view";
import { StatusBadge } from "./streams";

const DEFAULT_KEY = "alias/aws/kinesis";

export function KinesisStreamView({ stream }: { stream: string }) {
  const { tid } = useTarget();
  const summary = useOp<{ StreamDescriptionSummary?: Summary }>(
    "kinesis",
    "DescribeStreamSummary",
    { StreamName: stream },
    { refetchInterval: (q) => (isBusy(q.state.data?.StreamDescriptionSummary?.StreamStatus) ? 2000 : false) },
  );
  const s = summary.data?.StreamDescriptionSummary;
  const busy = isBusy(s?.StreamStatus);
  const shards = useShards(stream);
  const consumers = useConsumers(s?.StreamARN);

  return (
    <div className="mx-auto w-full max-w-5xl p-6">
      <PageHeader
        title={stream}
        description={<span className="text-xs">A Kinesis data stream.</span>}
        actions={s ? <StatusBadge status={s.StreamStatus} /> : null}
      >
        <Link
          href={`/t/${tid}/kinesis`}
          className="mb-1 inline-block text-sm text-muted-foreground hover:text-foreground"
        >
          ← Kinesis streams
        </Link>
      </PageHeader>
      {summary.isLoading ? (
        <Skeleton className="h-40" />
      ) : summary.isError ? (
        <p className="text-sm text-destructive" role="alert">
          {summary.error.message}
        </p>
      ) : (
        <div className="grid gap-6">
          <Overview s={s!} />
          {busy && (
            <p className="text-sm text-muted-foreground" role="status">
              The stream is {s?.StreamStatus?.toLowerCase() ?? "not ready"}: records and settings can be changed once it
              is active.
            </p>
          )}
          <Tabs defaultValue="records">
            <TabsList>
              <TabsTrigger value="records">Records</TabsTrigger>
              <TabsTrigger value="shards">Shards{shards.data ? ` (${shards.data.length})` : ""}</TabsTrigger>
              <TabsTrigger value="consumers">
                Consumers{consumers.data ? ` (${consumers.data.length})` : ""}
              </TabsTrigger>
              <TabsTrigger value="settings">Settings</TabsTrigger>
            </TabsList>
            <TabsContent value="records">
              <RecordsView stream={stream} disabled={busy} />
            </TabsContent>
            <TabsContent value="shards">
              <ShardsView stream={stream} />
            </TabsContent>
            <TabsContent value="consumers">
              <ConsumersView arn={s?.StreamARN} disabled={busy} />
            </TabsContent>
            <TabsContent value="settings" className="grid gap-6">
              <Capacity stream={stream} s={s!} disabled={busy} />
              <Retention stream={stream} hours={s?.RetentionPeriodHours ?? 24} disabled={busy} />
              <Metrics stream={stream} on={metricsOf(s!)} disabled={busy} />
              <Encryption stream={stream} s={s!} disabled={busy} />
              <Tags stream={stream} />
            </TabsContent>
          </Tabs>
        </div>
      )}
    </div>
  );
}

function Overview({ s }: { s: Summary }) {
  const rows: [string, React.ReactNode][] = [
    [
      "Mode",
      <Badge key="m" variant="outline">
        {modeOf(s)}
      </Badge>,
    ],
    [
      "Open shards",
      <span key="s" data-testid="open-shards">
        {s.OpenShardCount ?? "–"}
      </span>,
    ],
    ["Retention", s.RetentionPeriodHours ? retentionLabel(s.RetentionPeriodHours) : "–"],
    ["Consumers", s.ConsumerCount ?? 0],
    ["Encryption", s.EncryptionType === "KMS" ? `KMS (${s.KeyId ?? "key"})` : "none"],
    ["Created", s.StreamCreationTimestamp ? new Date(s.StreamCreationTimestamp).toLocaleString() : "–"],
  ];
  return (
    <section aria-label="Overview" className="rounded-lg border bg-card p-4">
      <dl className="grid gap-x-8 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt className="text-xs text-muted-foreground">{k}</dt>
            <dd className="mt-0.5">{v}</dd>
          </div>
        ))}
      </dl>
      {s.StreamARN && (
        <div className="mt-3 flex items-center gap-1 border-t pt-3 text-xs text-muted-foreground">
          <span className="font-mono break-all">{s.StreamARN}</span>
          <CopyButton value={s.StreamARN} label="Copy ARN" />
        </div>
      )}
    </section>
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

function Retention({ stream, hours, disabled }: { stream: string; hours: number; disabled: boolean }) {
  const [value, setValue] = useState<string | null>(null);
  const shown = value ?? String(hours);
  const error = validateRetention(shown);
  const wanted = Number(shown);
  const raise = useMutateOp("kinesis", "IncreaseStreamRetentionPeriod");
  const lower = useMutateOp("kinesis", "DecreaseStreamRetentionPeriod");
  const op = !error && wanted !== hours ? retentionOp(hours, wanted) : null;
  const m = op === "IncreaseStreamRetentionPeriod" ? raise : lower;
  return (
    <Section title="Retention" hint="How long records stay readable: 24 to 8760 hours.">
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          await m.mutateAsync({ StreamName: stream, RetentionPeriodHours: wanted }).then(
            () => {
              setValue(null);
              toast.success(`Retention is ${retentionLabel(wanted)}`);
            },
            () => {},
          );
        }}
      >
        <div className="grid gap-1.5">
          <Label htmlFor="k-retention">Hours</Label>
          <Input
            id="k-retention"
            className="w-32"
            inputMode="numeric"
            value={shown}
            onChange={(e) => setValue(e.target.value)}
            aria-invalid={!!error}
            disabled={disabled}
          />
        </div>
        <Button disabled={disabled || !op || m.isPending}>{m.isPending && <Spinner />} Save</Button>
        {error && <p className="text-xs text-destructive">{error}</p>}
      </form>
    </Section>
  );
}

function Metrics({ stream, on, disabled }: { stream: string; on: string[]; disabled: boolean }) {
  const runOp = useRunOp();
  const have = METRICS.filter((m) => on.includes(m) || on.includes("ALL"));
  const [picked, setPicked] = useState<string[] | null>(null);
  const want = picked ?? have;
  const { enable, disable } = metricChanges(on, want);
  const [saving, setSaving] = useState(false);
  async function save() {
    setSaving(true);
    try {
      if (enable.length)
        await runOp("kinesis", "EnableEnhancedMonitoring", { StreamName: stream, ShardLevelMetrics: enable });
      if (disable.length)
        await runOp("kinesis", "DisableEnhancedMonitoring", { StreamName: stream, ShardLevelMetrics: disable });
      setPicked(null);
      toast.success("Shard-level metrics saved");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  }
  return (
    <Section title="Shard-level metrics" hint="CloudWatch metrics the stream publishes for each shard.">
      <div className="grid gap-2 sm:grid-cols-2">
        {METRICS.map((m) => (
          <label key={m} className="flex items-center gap-2 text-sm">
            <Checkbox
              disabled={disabled}
              checked={want.includes(m)}
              onCheckedChange={(v) => setPicked(v ? [...want, m] : want.filter((x) => x !== m))}
              aria-label={m}
            />
            {m}
          </label>
        ))}
      </div>
      <div>
        <Button disabled={disabled || saving || (!enable.length && !disable.length)} onClick={save}>
          {saving && <Spinner />} Save metrics
        </Button>
      </div>
    </Section>
  );
}

function Encryption({ stream, s, disabled }: { stream: string; s: Summary; disabled: boolean }) {
  const aliases = useOp<{ Aliases?: { AliasName?: string }[] }>("kms", "ListAliases", {}, { retry: false });
  const [key, setKey] = useState(DEFAULT_KEY);
  const start = useMutateOp("kinesis", "StartStreamEncryption");
  const stop = useMutateOp("kinesis", "StopStreamEncryption");
  const encrypted = s.EncryptionType === "KMS";
  const keys = [
    DEFAULT_KEY,
    ...(aliases.data?.Aliases ?? []).map((a) => a.AliasName ?? "").filter((a) => a && a !== DEFAULT_KEY),
  ];
  return (
    <Section title="Encryption" hint="Server-side encryption with a KMS key.">
      {encrypted ? (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span>
            Encrypted with <code className="rounded bg-muted px-1">{s.KeyId}</code>
          </span>
          <Button
            variant="outline"
            disabled={disabled || stop.isPending}
            onClick={() => stop.mutate({ StreamName: stream, EncryptionType: "KMS", KeyId: s.KeyId ?? DEFAULT_KEY })}
          >
            {stop.isPending && <Spinner />} Turn off
          </Button>
        </div>
      ) : (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            start.mutate({ StreamName: stream, EncryptionType: "KMS", KeyId: key });
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor="k-key">Key</Label>
            <Select id="k-key" value={key} onChange={(e) => setKey(e.target.value)} disabled={disabled}>
              {keys.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </Select>
          </div>
          <Button disabled={disabled || start.isPending}>{start.isPending && <Spinner />} Turn on</Button>
        </form>
      )}
    </Section>
  );
}

function Tags({ stream }: { stream: string }) {
  const tags = useOp<{ Tags?: Tag[] }>("kinesis", "ListTagsForStream", { StreamName: stream });
  const add = useMutateOp("kinesis", "AddTagsToStream");
  const remove = useMutateOp("kinesis", "RemoveTagsFromStream");
  const [k, setK] = useState("");
  const [v, setV] = useState("");
  const list = tags.data?.Tags ?? [];
  const error = k
    ? validateTag(
        k,
        v,
        list.map((t) => t.Key),
      )
    : null;
  return (
    <Section title="Tags" hint="Labels on the stream.">
      {list.length > 0 && (
        <Table>
          <THead>
            <TR>
              <TH>Key</TH>
              <TH>Value</TH>
              <TH className="text-right">Actions</TH>
            </TR>
          </THead>
          <TBody>
            {list.map((t) => (
              <TR key={t.Key}>
                <TD className="font-mono text-xs">{t.Key}</TD>
                <TD className="font-mono text-xs">{t.Value}</TD>
                <TD className="text-right">
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Remove tag ${t.Key}`}
                    onClick={() => remove.mutate({ StreamName: stream, TagKeys: [t.Key] })}
                  >
                    <Trash2 className="text-destructive" />
                  </Button>
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          await add.mutateAsync({ StreamName: stream, Tags: { [k.trim()]: v } }).then(
            () => {
              setK("");
              setV("");
            },
            () => {},
          );
        }}
      >
        <div className="grid gap-1.5">
          <Label htmlFor="k-tag-key">Tag key</Label>
          <Input id="k-tag-key" className="w-44" value={k} onChange={(e) => setK(e.target.value)} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="k-tag-value">Tag value</Label>
          <Input id="k-tag-value" className="w-44" value={v} onChange={(e) => setV(e.target.value)} />
        </div>
        <Button disabled={!k.trim() || !!error || add.isPending}>
          {add.isPending ? <Spinner /> : <Plus />} Add tag
        </Button>
        {error && <p className="text-xs text-destructive">{error}</p>}
      </form>
    </Section>
  );
}

function Capacity({ stream, s, disabled }: { stream: string; s: Summary; disabled: boolean }) {
  const onDemand = modeOf(s) === "on-demand";
  const current = s.OpenShardCount ?? 1;
  const [target, setTarget] = useState("");
  const reshard = useMutateOp("kinesis", "UpdateShardCount");
  const mode = useMutateOp("kinesis", "UpdateStreamMode");
  const error = target ? validateShardTarget(target, current) : null;
  return (
    <Section
      title="Capacity"
      hint={
        onDemand
          ? "An on-demand stream manages its shards itself."
          : "A provisioned stream has the shards you give it. Changing the count closes the old shards and opens new ones."
      }
    >
      {!onDemand && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            await reshard
              .mutateAsync({ StreamName: stream, TargetShardCount: Number(target), ScalingType: "UNIFORM_SCALING" })
              .then(
                () => {
                  setTarget("");
                  toast.success(`Changing to ${target} shards`);
                },
                () => {},
              );
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor="k-target">New shard count (now {current})</Label>
            <Input
              id="k-target"
              className="w-32"
              inputMode="numeric"
              value={target}
              onChange={(e) => setTarget(e.target.value)}
              aria-invalid={!!error}
              disabled={disabled}
            />
          </div>
          <Button disabled={disabled || !target || !!error || reshard.isPending}>
            {reshard.isPending && <Spinner />} Change shard count
          </Button>
          {error && <p className="text-xs text-destructive">{error}</p>}
        </form>
      )}
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span>
          Mode: <Badge variant="outline">{onDemand ? "on-demand" : "provisioned"}</Badge>
        </span>
        <Button
          variant="outline"
          disabled={disabled || mode.isPending}
          onClick={() =>
            mode.mutate({
              StreamARN: s.StreamARN,
              StreamModeDetails: { StreamMode: onDemand ? "PROVISIONED" : "ON_DEMAND" },
            })
          }
        >
          {mode.isPending && <Spinner />} Switch to {onDemand ? "provisioned" : "on-demand"}
        </Button>
      </div>
    </Section>
  );
}
