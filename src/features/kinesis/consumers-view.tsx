"use client";
import { useQuery } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";

import { ConfirmDialog, CopyButton, EmptyState, Spinner } from "@/components/common";
import { useTarget } from "@/components/target-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { callOp, useMutateOp } from "@/lib/aws-client";

import { type Consumer, consumerBusy, validateConsumerName } from "./logic";

// The enhanced fan-out consumers of a stream: registered by name, each with its own read throughput.
export function useConsumers(arn: string | undefined) {
  const { tid, region } = useTarget();
  return useQuery({
    queryKey: [tid, "kinesis", "consumers", arn, region],
    enabled: !!arn,
    queryFn: async (): Promise<Consumer[]> => {
      const out: Consumer[] = [];
      let token: string | undefined;
      for (let page = 0; page < 20; page++) {
        const r = await callOp<{ Consumers?: Consumer[]; NextToken?: string }>(
          tid,
          "kinesis",
          "ListStreamConsumers",
          { StreamARN: arn, ...(token ? { NextToken: token } : {}) },
          region,
        );
        out.push(...(r.Consumers ?? []));
        token = r.NextToken;
        if (!token) break;
      }
      return out.sort((a, b) => (a.ConsumerName ?? "").localeCompare(b.ConsumerName ?? ""));
    },
    // a consumer that is being created or deleted is read again until it settles
    refetchInterval: (q) => (q.state.data?.some(consumerBusy) ? 2000 : false),
  });
}

export function ConsumersView({ arn, disabled }: { arn: string | undefined; disabled: boolean }) {
  const consumers = useConsumers(arn);
  const register = useMutateOp("kinesis", "RegisterStreamConsumer");
  const deregister = useMutateOp("kinesis", "DeregisterStreamConsumer");
  const [name, setName] = useState("");
  const [removing, setRemoving] = useState<Consumer | null>(null);
  const list = consumers.data ?? [];
  const nameError = name ? validateConsumerName(name) : null;
  const taken = list.some((c) => c.ConsumerName === name);

  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted-foreground">
        A consumer registered here reads the stream with its own throughput (enhanced fan-out), instead of sharing the
        read limit of the shards. A Lambda event source mapping can read through one.
      </p>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          await register.mutateAsync({ StreamARN: arn, ConsumerName: name }).then(
            () => setName(""),
            () => {},
          );
        }}
      >
        <div className="grid gap-1.5">
          <Label htmlFor="k-consumer">Consumer name</Label>
          <Input
            id="k-consumer"
            className="w-64"
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-invalid={!!nameError || taken}
          />
        </div>
        <Button disabled={disabled || !arn || !name || !!nameError || taken || register.isPending}>
          {register.isPending ? <Spinner /> : <Plus />} Register consumer
        </Button>
        {(nameError || taken) && (
          <p className="text-xs text-destructive">{nameError ?? `A consumer named “${name}” exists`}</p>
        )}
      </form>

      {consumers.isLoading ? (
        <Skeleton className="h-20" />
      ) : consumers.isError ? (
        <p className="text-sm text-destructive" role="alert">
          {consumers.error.message}
        </p>
      ) : list.length === 0 ? (
        <EmptyState title="No consumers" description="Register one to give a reader its own throughput." />
      ) : (
        <Table>
          <THead>
            <TR>
              <TH>Name</TH>
              <TH>Status</TH>
              <TH>ARN</TH>
              <TH>Registered</TH>
              <TH className="text-right">Actions</TH>
            </TR>
          </THead>
          <TBody>
            {list.map((c) => (
              <TR key={c.ConsumerARN ?? c.ConsumerName}>
                <TD className="font-medium">{c.ConsumerName}</TD>
                <TD>
                  <Badge variant={c.ConsumerStatus === "ACTIVE" ? "success" : consumerBusy(c) ? "warning" : "outline"}>
                    {(c.ConsumerStatus ?? "unknown").toLowerCase()}
                  </Badge>
                </TD>
                <TD className="font-mono text-xs break-all">
                  {c.ConsumerARN}
                  {c.ConsumerARN && <CopyButton value={c.ConsumerARN} label={`Copy ARN of ${c.ConsumerName}`} />}
                </TD>
                <TD className="text-xs text-muted-foreground">
                  {c.ConsumerCreationTimestamp ? new Date(c.ConsumerCreationTimestamp).toLocaleString() : "–"}
                </TD>
                <TD className="text-right">
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Deregister consumer ${c.ConsumerName}`}
                    disabled={consumerBusy(c)}
                    onClick={() => setRemoving(c)}
                  >
                    <Trash2 className="text-destructive" />
                  </Button>
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}

      <ConfirmDialog
        open={!!removing}
        onOpenChange={(v) => !v && setRemoving(null)}
        title={`Deregister consumer “${removing?.ConsumerName}”?`}
        description="Anything that reads the stream through it stops receiving records."
        confirmLabel="Deregister"
        onConfirm={() => deregister.mutateAsync({ StreamARN: arn, ConsumerName: removing!.ConsumerName })}
      />
    </div>
  );
}
