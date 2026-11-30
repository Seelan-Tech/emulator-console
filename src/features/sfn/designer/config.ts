// The settings of a state machine that the Config view edits, and what saving them calls. Pure (no calls, no React).
import { validateName } from "../logic";
import type { Described } from "../machine";

export const LOG_LEVELS = ["OFF", "ALL", "ERROR", "FATAL"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];
export type Tag = { key: string; value: string };
export type Config = {
  name: string;
  type: "STANDARD" | "EXPRESS";
  roleArn: string;
  logging: { level: LogLevel; includeExecutionData: boolean; logGroupArn: string };
  tracing: boolean;
  tags: Tag[];
};

export const newConfig = (): Config => ({
  name: "",
  type: "STANDARD",
  roleArn: "",
  logging: { level: "OFF", includeExecutionData: false, logGroupArn: "" },
  tracing: false,
  tags: [],
});

export function configOf(d: Described, tags: Tag[]): Config {
  const l = d.loggingConfiguration;
  const level = LOG_LEVELS.find((x) => x === l?.level) ?? "OFF";
  return {
    name: d.name,
    type: d.type === "EXPRESS" ? "EXPRESS" : "STANDARD",
    roleArn: d.roleArn ?? "",
    logging: {
      level,
      includeExecutionData: !!l?.includeExecutionData,
      logGroupArn: l?.destinations?.[0]?.cloudWatchLogsLogGroup?.logGroupArn ?? "",
    },
    tracing: !!d.tracingConfiguration?.enabled,
    tags,
  };
}

const MAX_TAGS = 50;

// What is wrong with the settings, in words. The name only counts while the machine is being made (it cannot change).
export function configProblems(c: Config, o: { isNew: boolean }): string[] {
  const out: string[] = [];
  if (o.isNew) {
    const n = validateName(c.name);
    if (n) out.push(n);
  }
  if (!c.roleArn.trim()) out.push("A role is required");
  else if (!/^arn:[\w-]+:iam::\d*:role\/.+/.test(c.roleArn.trim())) out.push("The role must be an IAM role ARN");
  if (c.logging.level !== "OFF" && !c.logging.logGroupArn.trim())
    out.push("Logging needs a CloudWatch Logs log group ARN");
  if (c.tags.length > MAX_TAGS) out.push(`A state machine can have ${MAX_TAGS} tags at most`);
  const seen = new Set<string>();
  for (const t of c.tags) {
    if (!t.key.trim()) out.push("A tag needs a key");
    else if (t.key.length > 128) out.push(`The tag key “${t.key.slice(0, 20)}…” is over 128 characters`);
    else if (t.key.toLowerCase().startsWith("aws:")) out.push(`The tag key “${t.key}” cannot start with aws:`);
    else if (seen.has(t.key)) out.push(`The tag key “${t.key}” is used twice`);
    seen.add(t.key);
    if (t.value.length > 256) out.push(`The value of tag “${t.key}” is over 256 characters`);
  }
  return out;
}

const loggingInput = (l: Config["logging"]) =>
  l.level === "OFF"
    ? { level: "OFF", includeExecutionData: false }
    : {
        level: l.level,
        includeExecutionData: l.includeExecutionData,
        destinations: [{ cloudWatchLogsLogGroup: { logGroupArn: l.logGroupArn.trim() } }],
      };

const sameLogging = (a: Config["logging"], b: Config["logging"]) =>
  a.level === b.level &&
  (a.level === "OFF" ||
    (a.includeExecutionData === b.includeExecutionData && a.logGroupArn.trim() === b.logGroupArn.trim()));

export type UpdateInput = {
  stateMachineArn: string;
  definition?: string;
  roleArn?: string;
  loggingConfiguration?: ReturnType<typeof loggingInput>;
  tracingConfiguration?: { enabled: boolean };
};
export type SavePlan = { update?: UpdateInput; tagsToAdd: Tag[]; tagsToRemove: string[] };

// What saving changes: one UpdateStateMachine with only the fields that differ, and the tags added, changed or removed.
export function savePlan(
  arn: string,
  original: { config: Config; definition: string },
  draft: { config: Config; definition: string },
): SavePlan {
  const update: UpdateInput = { stateMachineArn: arn };
  let changed = false;
  if (draft.definition !== original.definition) {
    update.definition = draft.definition;
    changed = true;
  }
  if (draft.config.roleArn.trim() !== original.config.roleArn) {
    update.roleArn = draft.config.roleArn.trim();
    changed = true;
  }
  if (!sameLogging(draft.config.logging, original.config.logging)) {
    update.loggingConfiguration = loggingInput(draft.config.logging);
    changed = true;
  }
  if (draft.config.tracing !== original.config.tracing) {
    update.tracingConfiguration = { enabled: draft.config.tracing };
    changed = true;
  }
  const before = new Map(original.config.tags.map((t) => [t.key, t.value]));
  const after = new Map(draft.config.tags.map((t) => [t.key, t.value]));
  return {
    ...(changed ? { update } : {}),
    tagsToAdd: [...after].filter(([k, v]) => before.get(k) !== v).map(([key, value]) => ({ key, value })),
    tagsToRemove: [...before.keys()].filter((k) => !after.has(k)),
  };
}

export const hasChanges = (p: SavePlan) => !!p.update || p.tagsToAdd.length > 0 || p.tagsToRemove.length > 0;

// The call that makes a new state machine.
export function createInput(c: Config, definition: string) {
  return {
    name: c.name,
    type: c.type,
    definition,
    roleArn: c.roleArn.trim(),
    ...(c.logging.level !== "OFF" ? { loggingConfiguration: loggingInput(c.logging) } : {}),
    ...(c.tracing ? { tracingConfiguration: { enabled: true } } : {}),
    ...(c.tags.length ? { tags: c.tags.map((t) => ({ key: t.key, value: t.value })) } : {}),
  };
}
