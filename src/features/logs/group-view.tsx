"use client";
import { useQuery } from "@tanstack/react-query";
import { ScrollText, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { ConfirmDialog, CopyButton, EmptyState, PageHeader } from "@/components/common";
import { useTarget } from "@/components/target-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input, Label, Select } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { callOp, useMutateOp, useOp } from "@/lib/aws-client";
import { hardNavigate } from "@/lib/navigation";
import { formatBytes, timeAgo } from "@/lib/utils";

import { EventsTab } from "./events-tab";
import { lambdaFunctionOfGroup, RETENTION_DAYS, retentionLabel } from "./logic";
import type { LogGroup } from "./logs";
import { SendTab } from "./send-tab";
import { StreamsTab } from "./streams-tab";

export function LogGroupView({ name }: { name: string }) {
  const { tid, region } = useTarget();
  // The prefix match can return other groups that start with the name: keep the exact one.
  const found = useQuery({
    queryKey: [tid, "logs", "group", name, region],
    queryFn: async () =>
      (
        await callOp<{ logGroups?: LogGroup[] }>(tid, "logs", "DescribeLogGroups", { logGroupNamePrefix: name }, region)
      ).logGroups?.find((g) => g.logGroupName === name) ?? null,
  });
  const [tab, setTab] = useState("events");
  const [stream, setStream] = useState("");
  const g = found.data;
  const fn = lambdaFunctionOfGroup(name);

  return (
    <div className="mx-auto w-full max-w-5xl p-6">
      <PageHeader
        title={name}
        actions={g && <Badge>{retentionLabel(g.retentionInDays)}</Badge>}
        description={
          g
            ? `${formatBytes(g.storedBytes) || "0 B"} stored · created ${timeAgo(g.creationTime ? new Date(g.creationTime) : undefined)}`
            : undefined
        }
      >
        <Link href={`/t/${tid}/logs`} className="mb-1 inline-block text-sm text-muted-foreground hover:text-foreground">
          ← CloudWatch Logs
        </Link>
      </PageHeader>
      {found.isLoading ? (
        <Skeleton className="h-40" />
      ) : found.isError ? (
        <p className="text-sm text-destructive" role="alert">
          {found.error.message}
        </p>
      ) : !g ? (
        <EmptyState
          icon={<ScrollText />}
          title="This log group does not exist"
          description="It may have been deleted, or it is in another region."
          action={
            <Button asChild variant="outline">
              <Link href={`/t/${tid}/logs`}>Back to log groups</Link>
            </Button>
          }
        />
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span className="flex items-center gap-1 font-mono">
              {g.logGroupArn}
              {g.logGroupArn && <CopyButton value={g.logGroupArn} label="Copy ARN" />}
            </span>
            {fn && (
              <Link className="text-primary hover:underline" href={`/t/${tid}/lambda/${encodeURIComponent(fn)}`}>
                Open function {fn}
              </Link>
            )}
          </div>
          <Tabs value={tab} onValueChange={setTab}>
            <TabsList>
              <TabsTrigger value="events">Events</TabsTrigger>
              <TabsTrigger value="streams">Streams</TabsTrigger>
              <TabsTrigger value="send">Send events</TabsTrigger>
              <TabsTrigger value="settings">Settings</TabsTrigger>
            </TabsList>
            <TabsContent value="events">
              <EventsTab group={name} stream={stream} onStream={setStream} />
            </TabsContent>
            <TabsContent value="streams">
              <StreamsTab
                group={name}
                onView={(s) => {
                  setStream(s);
                  setTab("events");
                }}
              />
            </TabsContent>
            <TabsContent value="send">
              <SendTab
                group={name}
                onSent={(s) => {
                  setStream(s);
                  setTab("events");
                }}
              />
            </TabsContent>
            <TabsContent value="settings">
              <Settings group={g} />
            </TabsContent>
          </Tabs>
        </>
      )}
    </div>
  );
}

function Settings({ group }: { group: LogGroup }) {
  const { tid } = useTarget();
  const name = group.logGroupName!;
  const arn = group.logGroupArn!;
  const put = useMutateOp("logs", "PutRetentionPolicy");
  const unset = useMutateOp("logs", "DeleteRetentionPolicy");
  const tag = useMutateOp("logs", "TagResource");
  const untag = useMutateOp("logs", "UntagResource");
  const del = useMutateOp("logs", "DeleteLogGroup");
  const tags = useOp<{ tags?: Record<string, string> }>("logs", "ListTagsForResource", { resourceArn: arn });
  const [days, setDays] = useState(group.retentionInDays === undefined ? "" : String(group.retentionInDays));
  const [tagKey, setTagKey] = useState("");
  const [tagValue, setTagValue] = useState("");
  const [confirm, setConfirm] = useState(false);
  const entries = Object.entries(tags.data?.tags ?? {}).sort(([a], [b]) => a.localeCompare(b));
  const changed = days !== (group.retentionInDays === undefined ? "" : String(group.retentionInDays));

  return (
    <div className="grid gap-5">
      <Card>
        <CardContent className="grid gap-3 pt-4">
          <Label htmlFor="retention">Retention</Label>
          <div className="flex flex-wrap items-center gap-2">
            <Select id="retention" className="w-48" value={days} onChange={(e) => setDays(e.target.value)}>
              <option value="">Never expire</option>
              {RETENTION_DAYS.map((d) => (
                <option key={d} value={d}>
                  {retentionLabel(d)}
                </option>
              ))}
            </Select>
            <Button
              disabled={!changed || put.isPending || unset.isPending}
              onClick={() =>
                days
                  ? put.mutate({ logGroupName: name, retentionInDays: Number(days) })
                  : unset.mutate({ logGroupName: name })
              }
            >
              Save retention
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">Events older than this are deleted.</p>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="grid gap-3 pt-4">
          <Label>Tags</Label>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              className="w-44"
              placeholder="key"
              aria-label="Tag key"
              value={tagKey}
              onChange={(e) => setTagKey(e.target.value)}
            />
            <Input
              className="w-56"
              placeholder="value"
              aria-label="Tag value"
              value={tagValue}
              onChange={(e) => setTagValue(e.target.value)}
            />
            <Button
              disabled={!tagKey.trim() || tag.isPending}
              onClick={() =>
                tag.mutate(
                  { resourceArn: arn, tags: { [tagKey.trim()]: tagValue } },
                  {
                    onSuccess: () => {
                      setTagKey("");
                      setTagValue("");
                    },
                  },
                )
              }
            >
              Add tag
            </Button>
          </div>
          {entries.length === 0 ? (
            <p className="text-sm text-muted-foreground">No tags.</p>
          ) : (
            <Table>
              <THead>
                <TR>
                  <TH>Key</TH>
                  <TH>Value</TH>
                  <TH />
                </TR>
              </THead>
              <TBody>
                {entries.map(([k, v]) => (
                  <TR key={k}>
                    <TD>{k}</TD>
                    <TD>{v}</TD>
                    <TD className="text-right">
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={`Remove tag ${k}`}
                        onClick={() => untag.mutate({ resourceArn: arn, tagKeys: [k] })}
                      >
                        <Trash2 className="text-destructive" />
                      </Button>
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="pt-4">
          <Button variant="outline" className="text-destructive-text" onClick={() => setConfirm(true)}>
            <Trash2 /> Delete log group
          </Button>
        </CardContent>
      </Card>

      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`Delete “${name}”?`}
        description="Its streams and events are deleted with it. This cannot be undone."
        typeToConfirm={name}
        onConfirm={async () => {
          await del.mutateAsync({ logGroupName: name });
          hardNavigate(`/t/${tid}/logs`);
        }}
      />
    </div>
  );
}
