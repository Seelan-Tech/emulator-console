// Pure helpers for the CloudWatch Logs screens: names, retention, time windows, event levels and merging.
export const logGroupHref = (base: string, name: string) => `${base}/logs/detail?name=${encodeURIComponent(name)}`;

// The group a Lambda function writes to; the screen links back to the function.
export const lambdaFunctionOfGroup = (group: string): string | undefined => /^\/aws\/lambda\/([^/]+)$/.exec(group)?.[1];

export function validateGroupName(name: string): string | null {
  if (!name) return "Enter a name";
  if (name.length > 512) return "Use at most 512 characters";
  if (!/^[A-Za-z0-9_\-/.#]+$/.test(name)) return "Letters, digits and . - _ / # only";
  return null;
}

export function validateStreamName(name: string): string | null {
  if (!name) return "Enter a name";
  if (name.length > 512) return "Use at most 512 characters";
  if (/[:*]/.test(name)) return "Colons and asterisks are not allowed";
  return null;
}

// The values CloudWatch Logs accepts (the emulator rejects any other).
export const RETENTION_DAYS = [
  1, 3, 5, 7, 14, 30, 60, 90, 120, 150, 180, 365, 400, 545, 731, 1096, 1827, 2192, 2557, 2922, 3288, 3653,
] as const;

export function retentionLabel(days: number | undefined): string {
  if (days === undefined) return "Never expire";
  if (days % 365 === 0) return days === 365 ? "1 year" : `${days / 365} years`;
  if (days === 730 || days === 731) return "2 years";
  return days === 1 ? "1 day" : `${days} days`;
}

export const WINDOWS = [
  { label: "Last 15 minutes", ms: 15 * 60_000 },
  { label: "Last hour", ms: 60 * 60_000 },
  { label: "Last 24 hours", ms: 24 * 60 * 60_000 },
  { label: "Last 7 days", ms: 7 * 24 * 60 * 60_000 },
] as const;

export type LogEvent = {
  logStreamName?: string;
  timestamp?: number;
  message?: string;
  ingestionTime?: number;
  eventId?: string;
};

export type Level = "error" | "warn" | "info" | "debug";

const LEVEL_WORDS: Record<string, Level> = {
  ERROR: "error",
  ERR: "error",
  FATAL: "error",
  CRITICAL: "error",
  SEVERE: "error",
  WARN: "warn",
  WARNING: "warn",
  INFO: "info",
  DEBUG: "debug",
  TRACE: "debug",
};

// The level of a log line: the `level` or `severity` of a JSON line, else the first level word in the text
// ("[ERROR] boom", "… ERROR Invoke Error", "level=warn"). Undefined when the line says nothing.
export function eventLevel(message: string): Level | undefined {
  const text = message.trimStart();
  if (text.startsWith("{")) {
    try {
      const j = JSON.parse(text) as Record<string, unknown>;
      const v = j.level ?? j.severity ?? j.levelname ?? j.log_level;
      if (typeof v === "string") return LEVEL_WORDS[v.toUpperCase()];
    } catch {
      // not JSON: look at the text
    }
  }
  const m = /(?:^|[^A-Za-z])(ERROR|ERR|FATAL|CRITICAL|SEVERE|WARNING|WARN|INFO|DEBUG|TRACE)(?![A-Za-z])/i.exec(text);
  return m ? LEVEL_WORDS[m[1]!.toUpperCase()] : undefined;
}

// The FilterLogEvents request for the events view. An empty pattern and no stream choice are left out.
export function filterRequest(o: {
  group: string;
  now: number;
  windowMs: number;
  pattern: string;
  stream?: string;
  limit?: number;
  nextToken?: string;
}) {
  return {
    logGroupName: o.group,
    startTime: o.now - o.windowMs,
    limit: o.limit ?? 500,
    ...(o.pattern.trim() ? { filterPattern: o.pattern.trim() } : {}),
    ...(o.stream ? { logStreamNames: [o.stream] } : {}),
    ...(o.nextToken ? { nextToken: o.nextToken } : {}),
  };
}

// What "Send events" writes: one event per non-empty line, all stamped now (a call needs them in time order).
export function eventsFromText(text: string, now: number): { timestamp: number; message: string }[] {
  return text
    .split(/\r?\n/)
    .filter((l) => l.trim() !== "")
    .map((message) => ({ timestamp: now, message }));
}

export const eventsAsText = (events: LogEvent[]) =>
  events.map((e) =>
    `${new Date(e.timestamp ?? 0).toISOString()} ${e.logStreamName ?? ""} ${e.message ?? ""}`.trimEnd(),
  );
