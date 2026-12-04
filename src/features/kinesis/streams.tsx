"use client";
import { useQuery } from "@tanstack/react-query";
import { Plus, RefreshCw, Trash2, Waves } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { ConfirmDialog, EmptyState, PageHeader, Spinner } from "@/components/common";
import { useTarget } from "@/components/target-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input, Label, Select } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { callOp, useMutateOp } from "@/lib/aws-client";

import { isBusy, modeOf, retentionLabel, type Summary, validateShardCount, validateStreamName } from "./logic";

export function StatusBadge({ status }: { status: string | undefined }) {
  return (
    <Badge variant={status === "ACTIVE" ? "success" : isBusy(status) ? "warning" : "outline"}>
      {(status ?? "unknown").toLowerCase()}
    </Badge>
  );
}

export function KinesisStreams() {
  const { tid, region } = useTarget();
  const base = `/t/${tid}/kinesis`;
  // The list call names the streams; each one's details are read one after the other (the emulator drops bursts).
  const streams = useQuery({
    queryKey: [tid, "kinesis", "streams", region],
    queryFn: async (): Promise<Summary[]> => {
      const names: string[] = [];
      let token: string | undefined;
      for (let page = 0; page < 20; page++) {
        const r = await callOp<{ StreamNames?: string[]; HasMoreStreams?: boolean; NextToken?: string }>(
          tid,
          "kinesis",
          "ListStreams",
          token ? { NextToken: token } : {},
          region,
        );
        names.push(...(r.StreamNames ?? []));
        token = r.NextToken;
        if (!r.HasMoreStreams || !token) break;
      }
      const rows: Summary[] = [];
      for (const StreamName of names.sort()) {
        try {
          const { StreamDescriptionSummary } = await callOp<{ StreamDescriptionSummary?: Summary }>(
            tid,
            "kinesis",
            "DescribeStreamSummary",
            { StreamName },
            region,
          );
          rows.push({ StreamName, ...StreamDescriptionSummary });
        } catch (e) {
          // deleted since it was listed (by someone else, or by a delete that is finishing): it is simply gone
          if ((e as { awsName?: string }).awsName !== "ResourceNotFoundException") throw e;
        }
      }
      return rows;
    },
    // a stream that is still being created or changed is read again until it settles
    refetchInterval: (q) => (q.state.data?.some((s) => isBusy(s.StreamStatus)) ? 2000 : false),
  });
  const create = useMutateOp("kinesis", "CreateStream");
  const del = useMutateOp("kinesis", "DeleteStream");
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [mode, setMode] = useState<"PROVISIONED" | "ON_DEMAND">("PROVISIONED");
  const [shards, setShards] = useState("1");
  const [deleting, setDeleting] = useState<Summary | null>(null);
  const nameError = name ? validateStreamName(name) : null;
  const shardError = mode === "PROVISIONED" ? validateShardCount(shards) : null;

  return (
    <div className="mx-auto w-full max-w-5xl p-6">
      <PageHeader
        title="Kinesis streams"
        description="Data streams: records are written to shards and read back in order."
        actions={
          <>
            <Button variant="outline" size="icon" aria-label="Refresh" onClick={() => streams.refetch()}>
              {streams.isFetching ? <Spinner /> : <RefreshCw />}
            </Button>
            <Button onClick={() => setCreating(true)}>
              <Plus /> Create stream
            </Button>
          </>
        }
      />
      {streams.isLoading ? (
        <div className="grid gap-2">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-10" />
          ))}
        </div>
      ) : streams.isError ? (
        <p className="text-sm text-destructive" role="alert">
          {streams.error.message}
        </p>
      ) : (streams.data ?? []).length === 0 ? (
        <EmptyState
          icon={<Waves />}
          title="No streams"
          description="Create a stream to put records on and read them back."
          action={
            <Button onClick={() => setCreating(true)}>
              <Plus /> Create stream
            </Button>
          }
        />
      ) : (
        <Table>
          <THead>
            <TR>
              <TH>Name</TH>
              <TH>Status</TH>
              <TH>Mode</TH>
              <TH className="text-right">Shards</TH>
              <TH className="text-right">Retention</TH>
              <TH className="text-right">Consumers</TH>
              <TH className="text-right">Actions</TH>
            </TR>
          </THead>
          <TBody>
            {streams.data!.map((s) => (
              <TR key={s.StreamName}>
                <TD>
                  <Link
                    className="font-medium text-primary hover:underline"
                    href={`${base}/${encodeURIComponent(s.StreamName!)}`}
                  >
                    {s.StreamName}
                  </Link>
                  {s.EncryptionType && s.EncryptionType !== "NONE" ? (
                    <Badge variant="outline" className="ml-2">
                      encrypted
                    </Badge>
                  ) : null}
                </TD>
                <TD>
                  <StatusBadge status={s.StreamStatus} />
                </TD>
                <TD>
                  <Badge variant="outline">{modeOf(s)}</Badge>
                </TD>
                <TD className="text-right tabular-nums">{s.OpenShardCount ?? "–"}</TD>
                <TD className="text-right text-muted-foreground tabular-nums">
                  {s.RetentionPeriodHours ? retentionLabel(s.RetentionPeriodHours) : "–"}
                </TD>
                <TD className="text-right text-muted-foreground tabular-nums">{s.ConsumerCount ?? 0}</TD>
                <TD className="text-right">
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Delete stream ${s.StreamName}`}
                    disabled={s.StreamStatus === "DELETING"}
                    onClick={() => setDeleting(s)}
                  >
                    <Trash2 className="text-destructive" />
                  </Button>
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}

      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create stream</DialogTitle>
            <DialogDescription>
              A provisioned stream has the shards you ask for; an on-demand stream manages them itself.
            </DialogDescription>
          </DialogHeader>
          <form
            className="grid gap-3"
            onSubmit={async (e) => {
              e.preventDefault();
              await create
                .mutateAsync({
                  StreamName: name,
                  StreamModeDetails: { StreamMode: mode },
                  ...(mode === "PROVISIONED" ? { ShardCount: Number(shards) } : {}),
                })
                .then(
                  () => {
                    setCreating(false);
                    setName("");
                    setShards("1");
                    setMode("PROVISIONED");
                  },
                  () => {},
                );
            }}
          >
            <div className="grid gap-1.5">
              <Label htmlFor="k-name">Stream name</Label>
              <Input
                id="k-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoFocus
                aria-invalid={!!nameError}
              />
              {nameError && <p className="text-xs text-destructive">{nameError}</p>}
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="k-mode">Capacity mode</Label>
              <Select id="k-mode" value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
                <option value="PROVISIONED">Provisioned</option>
                <option value="ON_DEMAND">On-demand</option>
              </Select>
            </div>
            {mode === "PROVISIONED" && (
              <div className="grid gap-1.5">
                <Label htmlFor="k-shards">Shards</Label>
                <Input
                  id="k-shards"
                  inputMode="numeric"
                  value={shards}
                  onChange={(e) => setShards(e.target.value)}
                  aria-invalid={!!shardError}
                />
                {shardError && <p className="text-xs text-destructive">{shardError}</p>}
              </div>
            )}
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setCreating(false)}>
                Cancel
              </Button>
              <Button disabled={!name || !!nameError || !!shardError || create.isPending}>
                {create.isPending && <Spinner />} Create
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(v) => !v && setDeleting(null)}
        title={`Delete stream “${deleting?.StreamName}”?`}
        description={
          deleting?.ConsumerCount
            ? `Its ${deleting.ConsumerCount} consumer(s) are deleted with it, and all its records.`
            : "All its records are deleted."
        }
        typeToConfirm={deleting?.StreamName}
        onConfirm={() =>
          del.mutateAsync({ StreamName: deleting!.StreamName!, EnforceConsumerDeletion: !!deleting?.ConsumerCount })
        }
      />
    </div>
  );
}
