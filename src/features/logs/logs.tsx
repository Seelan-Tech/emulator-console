"use client";
import { useQuery } from "@tanstack/react-query";
import { Plus, ScrollText } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";

import { EmptyState, PageHeader, Spinner } from "@/components/common";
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
import { fetchPages } from "@/lib/paging";
import { formatBytes, timeAgo } from "@/lib/utils";

import { logGroupHref, RETENTION_DAYS, retentionLabel, validateGroupName } from "./logic";

export type LogGroup = {
  logGroupName?: string;
  logGroupArn?: string;
  creationTime?: number;
  retentionInDays?: number;
  storedBytes?: number;
};
type Page = { logGroups?: LogGroup[]; nextToken?: string };

const MAX_PAGES = 10;

// All groups of the target (50 a page), cached under [tid, "logs"] so a write refreshes them.
export function useLogGroups() {
  const { tid, region } = useTarget();
  return useQuery({
    queryKey: [tid, "logs", "all-groups", region],
    queryFn: () =>
      fetchPages(
        (nextToken) => callOp<Page>(tid, "logs", "DescribeLogGroups", { nextToken }, region),
        (p) => ({ items: p.logGroups ?? [], next: p.nextToken }),
        MAX_PAGES,
      ),
  });
}

export function LogGroupsList() {
  const { tid } = useTarget();
  const base = `/t/${tid}`;
  const list = useLogGroups();
  const create = useMutateOp("logs", "CreateLogGroup");
  const retain = useMutateOp("logs", "PutRetentionPolicy");
  const [filter, setFilter] = useState("");
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [days, setDays] = useState("");
  const nameError = name ? validateGroupName(name) : null;
  const groups = useMemo(
    () =>
      (list.data?.items ?? [])
        .filter((g) => (g.logGroupName ?? "").toLowerCase().includes(filter.trim().toLowerCase()))
        .sort((a, b) => (a.logGroupName ?? "").localeCompare(b.logGroupName ?? "")),
    [list.data, filter],
  );

  const open = (
    <Button onClick={() => setCreating(true)}>
      <Plus /> Create log group
    </Button>
  );

  return (
    <div className="mx-auto w-full max-w-5xl p-6">
      <PageHeader
        title="CloudWatch Logs"
        description="Log groups and the events in them: what your functions and workflows wrote."
        actions={open}
      />
      {list.isLoading ? (
        <div className="grid gap-2">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-10" />
          ))}
        </div>
      ) : list.isError ? (
        <p className="text-sm text-destructive" role="alert">
          {list.error.message}
        </p>
      ) : list.data!.items.length === 0 ? (
        <EmptyState
          icon={<ScrollText />}
          title="No log groups"
          description="A function that is allowed to write logs creates its group on its first run. You can also create one here."
          action={open}
        />
      ) : (
        <>
          <Input
            className="mb-3 max-w-xs"
            placeholder="Filter log groups"
            aria-label="Filter log groups"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <Table>
            <THead>
              <TR>
                <TH>Log group</TH>
                <TH>Retention</TH>
                <TH>Stored</TH>
                <TH>Created</TH>
              </TR>
            </THead>
            <TBody>
              {groups.map((g) => (
                <TR key={g.logGroupName}>
                  <TD>
                    <Link
                      className="font-medium text-primary hover:underline"
                      href={logGroupHref(base, g.logGroupName!)}
                    >
                      {g.logGroupName}
                    </Link>
                  </TD>
                  <TD>
                    <Badge variant="default">{retentionLabel(g.retentionInDays)}</Badge>
                  </TD>
                  <TD className="text-muted-foreground">{formatBytes(g.storedBytes)}</TD>
                  <TD className="text-muted-foreground" title={new Date(g.creationTime ?? 0).toISOString()}>
                    {timeAgo(g.creationTime ? new Date(g.creationTime) : undefined)}
                  </TD>
                </TR>
              ))}
              {groups.length === 0 && (
                <TR>
                  <TD colSpan={4} className="text-muted-foreground">
                    No log group matches &ldquo;{filter}&rdquo;.
                  </TD>
                </TR>
              )}
            </TBody>
          </Table>
          {list.data!.truncated && (
            <p className="mt-2 text-xs text-muted-foreground">
              Showing the first {list.data!.items.length} log groups; filter by name to find the rest.
            </p>
          )}
        </>
      )}

      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create log group</DialogTitle>
            <DialogDescription>Streams and events are added to it afterwards.</DialogDescription>
          </DialogHeader>
          <form
            className="grid gap-3"
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await create.mutateAsync({ logGroupName: name });
                if (days) await retain.mutateAsync({ logGroupName: name, retentionInDays: Number(days) });
                setCreating(false);
                setName("");
                setDays("");
              } catch {
                // the failed call already toasted
              }
            }}
          >
            <div className="grid gap-1.5">
              <Label htmlFor="lg-name">Name</Label>
              <Input
                id="lg-name"
                placeholder="/app/web"
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoFocus
                aria-invalid={!!nameError}
              />
              {nameError && <p className="text-xs text-destructive">{nameError}</p>}
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="lg-days">Retention</Label>
              <Select id="lg-days" value={days} onChange={(e) => setDays(e.target.value)}>
                <option value="">Never expire</option>
                {RETENTION_DAYS.map((d) => (
                  <option key={d} value={d}>
                    {retentionLabel(d)}
                  </option>
                ))}
              </Select>
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setCreating(false)}>
                Cancel
              </Button>
              <Button disabled={!name || !!nameError || create.isPending || retain.isPending}>
                {(create.isPending || retain.isPending) && <Spinner />} Create
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
