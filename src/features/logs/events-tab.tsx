"use client";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw, ScrollText, Search } from "lucide-react";
import { useState } from "react";

import { CopyButton, EmptyState, Spinner } from "@/components/common";
import { useTarget } from "@/components/target-context";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { callOp } from "@/lib/aws-client";
import { fetchPages } from "@/lib/paging";
import { cn } from "@/lib/utils";

import { formatJsonLine } from "../lambda/logs";
import { eventLevel, eventsAsText, filterRequest, type LogEvent, WINDOWS } from "./logic";
import { useLogStreams } from "./streams-tab";

type Page = { events?: LogEvent[]; nextToken?: string };

const PAGE = 500;
const MAX_PAGES = 5; // sequential: the emulator drops connections under bursts
const RENDER = 500;

const BORDER = { error: "border-l-destructive", warn: "border-l-warning", info: "", debug: "" } as const;

// Events of the whole group (FilterLogEvents), newest first, or of one stream. The pattern is CloudWatch's own syntax:
// a word, "a phrase", ?this ?that, or { $.level = "ERROR" } for JSON lines.
export function EventsTab({
  group,
  stream,
  onStream,
}: {
  group: string;
  stream: string;
  onStream: (s: string) => void;
}) {
  const { tid, region } = useTarget();
  const streams = useLogStreams(group);
  const [windowMs, setWindowMs] = useState<number>(WINDOWS[1].ms);
  const [draft, setDraft] = useState("");
  const [pattern, setPattern] = useState("");
  const [auto, setAuto] = useState(false);
  const [pretty, setPretty] = useState(true);
  const [all, setAll] = useState(false);

  const events = useQuery({
    queryKey: [tid, "logs", "events", group, region, windowMs, pattern, stream],
    queryFn: async () => {
      // One start time for every page: a token is only valid with the request that produced it.
      const now = Date.now();
      const r = await fetchPages(
        (nextToken) =>
          callOp<Page>(
            tid,
            "logs",
            "FilterLogEvents",
            filterRequest({ group, now, windowMs, pattern, stream, limit: PAGE, nextToken }),
            region,
          ),
        (p) => ({ items: p.events ?? [], next: p.nextToken }),
        MAX_PAGES,
      );
      r.items.sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0));
      return r;
    },
    refetchInterval: auto ? 4000 : false,
  });

  const items = events.data?.items ?? [];
  const shown = all ? items : items.slice(0, RENDER);
  const names = (streams.data?.items ?? []).map((s) => s.logStreamName!);
  if (stream && !names.includes(stream) && streams.data) names.push(stream);

  return (
    <div data-testid="log-events">
      <form
        className="mb-3 flex flex-wrap items-center gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          setPattern(draft.trim());
        }}
      >
        <Input
          className="w-72"
          placeholder='Filter pattern: ERROR, "a phrase", { $.level = "ERROR" }'
          aria-label="Filter pattern"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
        <Button type="submit" variant="outline">
          <Search /> Filter
        </Button>
        <Select
          className="w-44"
          aria-label="Time window"
          value={String(windowMs)}
          onChange={(e) => setWindowMs(Number(e.target.value))}
        >
          {WINDOWS.map((w) => (
            <option key={w.ms} value={w.ms}>
              {w.label}
            </option>
          ))}
        </Select>
        <Select className="w-56" aria-label="Stream" value={stream} onChange={(e) => onStream(e.target.value)}>
          <option value="">All streams</option>
          {names.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </Select>
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label="Refresh events"
          onClick={() => void Promise.all([events.refetch(), streams.refetch()])}
        >
          {events.isFetching ? <Spinner /> : <RefreshCw />}
        </Button>
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          <Switch checked={auto} onCheckedChange={setAuto} aria-label="Auto-refresh events" /> Auto-refresh
        </label>
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          <Switch checked={pretty} onCheckedChange={setPretty} aria-label="Format JSON in events" /> Format JSON
        </label>
        {items.length > 0 && (
          <span className="ml-auto flex items-center gap-1 text-xs text-muted-foreground">
            {items.length} event{items.length === 1 ? "" : "s"}
            <CopyButton value={eventsAsText(items).join("\n")} label="Copy events" />
          </span>
        )}
      </form>

      {events.isLoading ? (
        <div className="grid gap-2">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-8" />
          ))}
        </div>
      ) : events.isError ? (
        <p className="text-sm text-destructive" role="alert">
          {events.error.message}
        </p>
      ) : items.length === 0 ? (
        <EmptyState
          icon={<ScrollText />}
          title={pattern || stream ? "No events match" : "No events in this time window"}
          description={
            pattern || stream
              ? "Try a wider time window or a different pattern."
              : "Send an event from the Send events tab, or run whatever writes to this group. Logs can lag a few seconds."
          }
        />
      ) : (
        <>
          <ul className="divide-y rounded-md border bg-card font-mono text-xs">
            {shown.map((e, i) => {
              const level = eventLevel(e.message ?? "");
              return (
                <li
                  key={`${e.eventId ?? ""}-${e.timestamp}-${i}`}
                  className={cn("border-l-2 border-l-transparent px-3 py-1.5", level && BORDER[level])}
                  data-testid="log-event"
                  data-level={level}
                >
                  <div className="flex flex-wrap gap-x-3 text-muted-foreground">
                    <time dateTime={new Date(e.timestamp ?? 0).toISOString()}>
                      {new Date(e.timestamp ?? 0).toLocaleString()}
                    </time>
                    {!stream && <span className="truncate">{e.logStreamName}</span>}
                  </div>
                  <pre className="break-all whitespace-pre-wrap">
                    {pretty ? formatJsonLine((e.message ?? "").replace(/\r?\n$/, "")) : (e.message ?? "")}
                  </pre>
                </li>
              );
            })}
          </ul>
          {!all && items.length > RENDER && (
            <Button className="mt-2" size="sm" variant="ghost" onClick={() => setAll(true)}>
              Show all {items.length} events
            </Button>
          )}
          {events.data!.truncated && (
            <p className="mt-2 text-xs text-muted-foreground">
              Showing the first {PAGE * MAX_PAGES} events of this window; narrow the time window or the pattern to see
              the rest.
            </p>
          )}
        </>
      )}
    </div>
  );
}
