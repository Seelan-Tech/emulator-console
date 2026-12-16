"use client";
import { Send } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Spinner } from "@/components/common";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input, Label, Textarea } from "@/components/ui/input";
import { useRunOp } from "@/lib/aws-client";

import { eventsFromText, validateStreamName } from "./logic";
import { useLogStreams } from "./streams-tab";

// Writes events by hand: to test a filter, a dashboard or a function's log reader. One event per line.
export function SendTab({ group, onSent }: { group: string; onSent: (stream: string) => void }) {
  const run = useRunOp();
  const streams = useLogStreams(group);
  const [stream, setStream] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const streamError = stream ? validateStreamName(stream) : null;
  const events = eventsFromText(text, Date.now());
  const known = (streams.data?.items ?? []).some((s) => s.logStreamName === stream);

  async function send() {
    setBusy(true);
    try {
      if (!known) await run("logs", "CreateLogStream", { logGroupName: group, logStreamName: stream });
      await run("logs", "PutLogEvents", {
        logGroupName: group,
        logStreamName: stream,
        logEvents: eventsFromText(text, Date.now()),
      });
      toast.success(`${events.length} event${events.length === 1 ? "" : "s"} sent`);
      setText("");
      onSent(stream);
    } catch (e) {
      toast.error((e as Error).message);
    }
    setBusy(false);
  }

  return (
    <Card>
      <CardContent className="grid gap-3 pt-4">
        <div className="grid gap-1.5">
          <Label htmlFor="send-stream">Stream</Label>
          <Input
            id="send-stream"
            className="max-w-md"
            list="send-streams"
            placeholder="Pick one or type a new name"
            value={stream}
            onChange={(e) => setStream(e.target.value)}
            aria-invalid={!!streamError}
          />
          <datalist id="send-streams">
            {(streams.data?.items ?? []).map((s) => (
              <option key={s.logStreamName} value={s.logStreamName} />
            ))}
          </datalist>
          {streamError ? (
            <p className="text-xs text-destructive">{streamError}</p>
          ) : (
            stream &&
            !known &&
            streams.data && <p className="text-xs text-muted-foreground">A new stream, created when you send.</p>
          )}
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="send-text">Events</Label>
          <Textarea
            id="send-text"
            className="min-h-32 font-mono text-xs"
            placeholder={'One event per line, e.g.\n{"level":"ERROR","msg":"payment failed"}'}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">Each line is an event stamped with the current time.</p>
        </div>
        <Button
          className="justify-self-start"
          disabled={!stream || !!streamError || events.length === 0 || busy}
          onClick={() => void send()}
        >
          {busy ? <Spinner /> : <Send />} Send {events.length || ""} event{events.length === 1 ? "" : "s"}
        </Button>
      </CardContent>
    </Card>
  );
}
