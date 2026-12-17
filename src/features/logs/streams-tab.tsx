"use client";
import { useQuery } from "@tanstack/react-query";
import { ScrollText, Trash2 } from "lucide-react";
import { useState } from "react";

import { ConfirmDialog, EmptyState } from "@/components/common";
import { useTarget } from "@/components/target-context";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { callOp, useMutateOp } from "@/lib/aws-client";
import { fetchPages } from "@/lib/paging";
import { timeAgo } from "@/lib/utils";

export type LogStream = {
  logStreamName?: string;
  creationTime?: number;
  firstEventTimestamp?: number;
  lastEventTimestamp?: number;
};
type Page = { logStreams?: LogStream[]; nextToken?: string };

// The streams of a group, the ones that wrote last first. Cached under [tid, "logs"] so a write refreshes them.
export function useLogStreams(group: string) {
  const { tid, region } = useTarget();
  return useQuery({
    queryKey: [tid, "logs", "all-streams", group, region],
    staleTime: 0, // functions and agents add streams on their own: look again whenever a tab shows them
    queryFn: async () => {
      const r = await fetchPages(
        (nextToken) => callOp<Page>(tid, "logs", "DescribeLogStreams", { logGroupName: group, nextToken }, region),
        (p) => ({ items: p.logStreams ?? [], next: p.nextToken }),
        10,
      );
      r.items.sort(
        (a, b) =>
          (b.lastEventTimestamp ?? b.creationTime ?? 0) - (a.lastEventTimestamp ?? a.creationTime ?? 0) ||
          (a.logStreamName ?? "").localeCompare(b.logStreamName ?? ""),
      );
      return r;
    },
  });
}

const when = (ms: number | undefined) => (ms ? timeAgo(new Date(ms)) : "");

export function StreamsTab({ group, onView }: { group: string; onView: (stream: string) => void }) {
  const streams = useLogStreams(group);
  const del = useMutateOp("logs", "DeleteLogStream");
  const [deleting, setDeleting] = useState<string | null>(null);

  if (streams.isLoading) return <Skeleton className="h-24" />;
  if (streams.isError)
    return (
      <p className="text-sm text-destructive" role="alert">
        {streams.error.message}
      </p>
    );
  const items = streams.data!.items;
  return (
    <>
      {items.length === 0 ? (
        <EmptyState
          icon={<ScrollText />}
          title="No streams"
          description="A stream is one source writing to the group (a function instance, a container). Send events to create one."
        />
      ) : (
        <Table>
          <THead>
            <TR>
              <TH>Stream</TH>
              <TH>Last event</TH>
              <TH>First event</TH>
              <TH>Created</TH>
              <TH />
            </TR>
          </THead>
          <TBody>
            {items.map((s) => (
              <TR key={s.logStreamName}>
                <TD className="font-mono text-xs">{s.logStreamName}</TD>
                <TD className="text-muted-foreground">{when(s.lastEventTimestamp) || "no events"}</TD>
                <TD className="text-muted-foreground">{when(s.firstEventTimestamp)}</TD>
                <TD className="text-muted-foreground">{when(s.creationTime)}</TD>
                <TD className="text-right whitespace-nowrap">
                  <Button size="sm" variant="ghost" onClick={() => onView(s.logStreamName!)}>
                    View events
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Delete stream ${s.logStreamName}`}
                    onClick={() => setDeleting(s.logStreamName!)}
                  >
                    <Trash2 className="text-destructive" />
                  </Button>
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
      {streams.data!.truncated && (
        <p className="mt-2 text-xs text-muted-foreground">Showing the first {items.length} streams.</p>
      )}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(v) => !v && setDeleting(null)}
        title={`Delete stream “${deleting}”?`}
        description="Its events are deleted with it."
        onConfirm={() => del.mutateAsync({ logGroupName: group, logStreamName: deleting! })}
      />
    </>
  );
}
