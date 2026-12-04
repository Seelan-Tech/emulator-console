"use client";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";

import { CopyButton, EmptyState, Spinner } from "@/components/common";
import { useTarget } from "@/components/target-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { callOp } from "@/lib/aws-client";

import { childrenOf, hashShare, isOpen, type Shard, sortShards } from "./records";

// Every shard of a stream, closed ones included (after a reshard the parents stay, with an ending sequence number).
export function useShards(stream: string) {
  const { tid, region } = useTarget();
  return useQuery({
    queryKey: [tid, "kinesis", "shards", stream, region],
    queryFn: async (): Promise<Shard[]> => {
      const out: Shard[] = [];
      let token: string | undefined;
      for (let page = 0; page < 20; page++) {
        // a page after the first is asked for by its token alone
        const r = await callOp<{ Shards?: Shard[]; NextToken?: string }>(
          tid,
          "kinesis",
          "ListShards",
          token ? { NextToken: token } : { StreamName: stream },
          region,
        );
        out.push(...(r.Shards ?? []));
        token = r.NextToken;
        if (!token) break;
      }
      return sortShards(out);
    },
  });
}

export function ShardsView({ stream }: { stream: string }) {
  const shards = useShards(stream);
  const all = shards.data ?? [];
  const closed = all.filter((s) => !isOpen(s)).length;
  return (
    <div className="grid gap-3">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {all.length - closed} open{closed ? `, ${closed} closed` : ""}. A closed shard was split or merged: it keeps
          the records it had until they expire, and its children carry on from it.
        </p>
        <Button variant="outline" size="icon" aria-label="Refresh shards" onClick={() => shards.refetch()}>
          {shards.isFetching ? <Spinner /> : <RefreshCw />}
        </Button>
      </div>
      {shards.isLoading ? (
        <Skeleton className="h-24" />
      ) : shards.isError ? (
        <p className="text-sm text-destructive" role="alert">
          {shards.error.message}
        </p>
      ) : all.length === 0 ? (
        <EmptyState title="No shards" description="The stream has no shards yet." />
      ) : (
        <Table>
          <THead>
            <TR>
              <TH>Shard</TH>
              <TH>State</TH>
              <TH>Hash keys</TH>
              <TH>Parent</TH>
              <TH>First sequence number</TH>
              <TH>Last sequence number</TH>
            </TR>
          </THead>
          <TBody>
            {all.map((s) => {
              const kids = childrenOf(all, s.ShardId);
              const first = s.SequenceNumberRange?.StartingSequenceNumber;
              const last = s.SequenceNumberRange?.EndingSequenceNumber;
              return (
                <TR key={s.ShardId}>
                  <TD className="font-mono text-xs">{s.ShardId}</TD>
                  <TD>
                    <Badge variant={isOpen(s) ? "success" : "outline"}>{isOpen(s) ? "open" : "closed"}</Badge>
                    {kids.length > 0 && (
                      <div className="mt-1 text-xs text-muted-foreground">
                        into {kids.map((k) => k.replace("shardId-", "")).join(", ")}
                      </div>
                    )}
                  </TD>
                  <TD className="text-xs tabular-nums">{hashShare(s)}</TD>
                  <TD className="font-mono text-xs">{s.ParentShardId ?? "–"}</TD>
                  <TD className="font-mono text-xs break-all">
                    {first ?? "–"}
                    {first && <CopyButton value={first} label={`Copy first sequence number of ${s.ShardId}`} />}
                  </TD>
                  <TD className="font-mono text-xs break-all">
                    {last ?? <span className="text-muted-foreground">–</span>}
                  </TD>
                </TR>
              );
            })}
          </TBody>
        </Table>
      )}
    </div>
  );
}
