"use client";
import { useQuery } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { ConfirmDialog, CopyButton, Spinner } from "@/components/common";
import { useTarget } from "@/components/target-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { callOp, useMutateOp } from "@/lib/aws-client";

import type { Described } from "../machine";
import { when } from "../machines";
import { RolePicker } from "../role-picker";
import { useRoleTrust } from "../roles";
import { type Config, LOG_LEVELS, type LogLevel } from "./config";

// The settings of the machine itself: its name and type, the role it runs as, logging, tracing and tags, and (once it
// exists) its published versions and aliases. What is edited here is a draft until it is saved with the definition.
export function ConfigView({
  config,
  onChange,
  existing,
  problems,
  unsaved,
}: {
  config: Config;
  onChange: (c: Config) => void;
  existing?: Described;
  problems: string[];
  /** Something is unsaved: versions are made from what is stored, so they wait for a save. */
  unsaved: boolean;
}) {
  const isNew = !existing;
  const set = (patch: Partial<Config>) => onChange({ ...config, ...patch });
  const trust = useRoleTrust(/^arn:/.test(config.roleArn.trim()) ? config.roleArn.trim() : undefined);
  return (
    <div className="grid max-w-3xl gap-8">
      {problems.length > 0 && (
        <ul className="grid gap-1 text-sm text-destructive" role="alert">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}

      <section aria-labelledby="cfg-general" className="grid gap-3">
        <h2 id="cfg-general" className="text-sm font-semibold">
          General
        </h2>
        <div className="grid grid-cols-[1fr_10rem] gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="cfg-name">Name</Label>
            <Input
              id="cfg-name"
              value={config.name}
              onChange={(e) => set({ name: e.target.value })}
              readOnly={!isNew}
              aria-describedby="cfg-name-note"
            />
            <p id="cfg-name-note" className="text-xs text-muted-foreground">
              {isNew ? "1 to 80 characters. It cannot be changed afterwards." : "A name cannot be changed."}
            </p>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="cfg-type">Type</Label>
            <Select
              id="cfg-type"
              value={config.type}
              disabled={!isNew}
              onChange={(e) => set({ type: e.target.value === "EXPRESS" ? "EXPRESS" : "STANDARD" })}
            >
              <option value="STANDARD">Standard</option>
              <option value="EXPRESS">Express</option>
            </Select>
          </div>
        </div>
        {existing && (
          <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span className="font-mono">{existing.stateMachineArn}</span>
            <CopyButton value={existing.stateMachineArn} label="Copy ARN" />
            {existing.creationDate && <span>created {when(existing.creationDate)}</span>}
          </p>
        )}
      </section>

      <section aria-labelledby="cfg-role" className="grid gap-2">
        <h2 id="cfg-role" className="text-sm font-semibold">
          Execution role
        </h2>
        <RolePicker
          value={config.roleArn}
          onChange={(roleArn) => set({ roleArn })}
          suggestName={config.name}
          id="cfg-role-arn"
        />
        {trust.data === true && <Badge variant="success">Step Functions can use it</Badge>}
        {trust.data === false && <Badge variant="warning">Step Functions cannot assume it</Badge>}
      </section>

      <section aria-labelledby="cfg-logging" className="grid gap-3">
        <h2 id="cfg-logging" className="text-sm font-semibold">
          Logging
        </h2>
        <div className="grid gap-1.5">
          <Label htmlFor="cfg-log-level">Log level</Label>
          <Select
            id="cfg-log-level"
            className="w-48"
            value={config.logging.level}
            onChange={(e) => set({ logging: { ...config.logging, level: e.target.value as LogLevel } })}
          >
            {LOG_LEVELS.map((l) => (
              <option key={l} value={l}>
                {l === "OFF" ? "Off" : l[0] + l.slice(1).toLowerCase()}
              </option>
            ))}
          </Select>
        </div>
        {config.logging.level !== "OFF" && (
          <>
            <div className="grid gap-1.5">
              <Label htmlFor="cfg-log-group">Log group ARN</Label>
              <Input
                id="cfg-log-group"
                className="font-mono text-xs"
                placeholder="arn:aws:logs:us-east-1:000000000000:log-group:/my-group:*"
                value={config.logging.logGroupArn}
                onChange={(e) => set({ logging: { ...config.logging, logGroupArn: e.target.value } })}
              />
              <p className="text-xs text-muted-foreground">
                The role must be allowed to write to it, or saving is refused with “not authorized to access the Log
                Destination”.
              </p>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <Switch
                checked={config.logging.includeExecutionData}
                onCheckedChange={(v) => set({ logging: { ...config.logging, includeExecutionData: v } })}
                aria-label="Include execution data"
              />
              Include execution data
            </label>
          </>
        )}
      </section>

      <section aria-labelledby="cfg-tracing" className="grid gap-2">
        <h2 id="cfg-tracing" className="text-sm font-semibold">
          Tracing
        </h2>
        <label className="flex items-center gap-2 text-sm">
          <Switch
            checked={config.tracing}
            onCheckedChange={(tracing) => set({ tracing })}
            aria-label="Enable X-Ray tracing"
          />
          Enable X-Ray tracing
        </label>
      </section>

      <Tags tags={config.tags} onChange={(tags) => set({ tags })} />

      {existing && <Versions machine={existing} unsaved={unsaved} />}
    </div>
  );
}

function Tags({ tags, onChange }: { tags: Config["tags"]; onChange: (t: Config["tags"]) => void }) {
  return (
    <section aria-labelledby="cfg-tags" className="grid gap-2">
      <h2 id="cfg-tags" className="text-sm font-semibold">
        Tags
      </h2>
      {tags.map((t, i) => (
        <div key={i} className="flex items-center gap-2">
          <Input
            aria-label={`Tag ${i + 1} key`}
            className="max-w-48"
            placeholder="key"
            value={t.key}
            onChange={(e) => onChange(tags.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)))}
          />
          <Input
            aria-label={`Tag ${i + 1} value`}
            className="max-w-64"
            placeholder="value"
            value={t.value}
            onChange={(e) => onChange(tags.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))}
          />
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label={`Remove tag ${t.key || i + 1}`}
            onClick={() => onChange(tags.filter((_, j) => j !== i))}
          >
            <Trash2 className="text-destructive" />
          </Button>
        </div>
      ))}
      <div>
        <Button type="button" variant="outline" size="sm" onClick={() => onChange([...tags, { key: "", value: "" }])}>
          <Plus /> Add tag
        </Button>
      </div>
    </section>
  );
}

type Alias = { arn: string; name: string; version?: string };

// Published versions and aliases act at once (they are not part of the draft): a version is a snapshot of what is stored.
function Versions({ machine, unsaved }: { machine: Described; unsaved: boolean }) {
  const { tid, region } = useTarget();
  const arn = machine.stateMachineArn;
  const versions = useQuery({
    queryKey: [tid, "sfn", "versions", arn, region],
    queryFn: async () =>
      (
        await callOp<{ stateMachineVersions?: { stateMachineVersionArn: string; creationDate?: string }[] }>(
          tid,
          "sfn",
          "ListStateMachineVersions",
          { stateMachineArn: arn },
          region,
        )
      ).stateMachineVersions ?? [],
  });
  // one call per alias, to say which version it points at (sequentially: the emulator drops bursts)
  const aliases = useQuery({
    queryKey: [tid, "sfn", "aliases", arn, region],
    queryFn: async (): Promise<Alias[]> => {
      const { stateMachineAliases = [] } = await callOp<{ stateMachineAliases?: { stateMachineAliasArn: string }[] }>(
        tid,
        "sfn",
        "ListStateMachineAliases",
        { stateMachineArn: arn },
        region,
      );
      const out: Alias[] = [];
      for (const a of stateMachineAliases.slice(0, 25)) {
        let version: string | undefined;
        try {
          const d = await callOp<{ routingConfiguration?: { stateMachineVersionArn: string }[] }>(
            tid,
            "sfn",
            "DescribeStateMachineAlias",
            { stateMachineAliasArn: a.stateMachineAliasArn },
            region,
          );
          version = d.routingConfiguration?.[0]?.stateMachineVersionArn;
        } catch {
          // an alias that cannot be described is still listed
        }
        out.push({ arn: a.stateMachineAliasArn, name: a.stateMachineAliasArn.split(":").pop() ?? "", version });
      }
      return out;
    },
  });
  const publish = useMutateOp<{ stateMachineVersionArn: string }>("sfn", "PublishStateMachineVersion");
  const createAlias = useMutateOp("sfn", "CreateStateMachineAlias");
  const deleteAlias = useMutateOp("sfn", "DeleteStateMachineAlias");
  const [description, setDescription] = useState("");
  const [aliasName, setAliasName] = useState("");
  const [aliasVersion, setAliasVersion] = useState("");
  const [deleting, setDeleting] = useState<Alias | null>(null);
  const versionNo = (v: string | undefined) => v?.split(":").pop() ?? "";
  const list = versions.data ?? [];
  const pointsAt = aliasVersion || list[list.length - 1]?.stateMachineVersionArn || "";

  return (
    <section aria-labelledby="cfg-versions" className="grid gap-3">
      <h2 id="cfg-versions" className="text-sm font-semibold">
        Versions and aliases
      </h2>
      {unsaved && (
        <p className="text-xs text-warning-text" role="status">
          Save first: a version is made from what is stored.
        </p>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <div className="grid gap-1.5">
          <Label htmlFor="cfg-version-desc">Description (optional)</Label>
          <Input
            id="cfg-version-desc"
            className="w-64"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={unsaved || publish.isPending}
          onClick={() =>
            publish.mutate(
              { stateMachineArn: arn, ...(description ? { description } : {}) },
              {
                onSuccess: (r) => {
                  setDescription("");
                  toast.success(`Published version ${versionNo(r.stateMachineVersionArn)}`);
                },
              },
            )
          }
        >
          {publish.isPending && <Spinner />} Publish version
        </Button>
      </div>
      {versions.isLoading ? null : list.length === 0 ? (
        <p className="text-sm text-muted-foreground">No versions published.</p>
      ) : (
        <ul className="flex flex-wrap gap-2" aria-label="Versions">
          {list.map((v) => (
            <li key={v.stateMachineVersionArn}>
              <Badge variant="outline">
                version {versionNo(v.stateMachineVersionArn)}
                {v.creationDate ? ` · ${when(v.creationDate)}` : ""}
              </Badge>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <div className="grid gap-1.5">
          <Label htmlFor="cfg-alias-name">Alias name</Label>
          <Input
            id="cfg-alias-name"
            className="w-40"
            value={aliasName}
            onChange={(e) => setAliasName(e.target.value)}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="cfg-alias-version">Points at</Label>
          <Select
            id="cfg-alias-version"
            className="w-40"
            value={pointsAt}
            onChange={(e) => setAliasVersion(e.target.value)}
          >
            {list.map((v) => (
              <option key={v.stateMachineVersionArn} value={v.stateMachineVersionArn}>
                version {versionNo(v.stateMachineVersionArn)}
              </option>
            ))}
          </Select>
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={!aliasName || !pointsAt || createAlias.isPending}
          onClick={() =>
            createAlias.mutate(
              {
                name: aliasName,
                routingConfiguration: [{ stateMachineVersionArn: pointsAt, weight: 100 }],
              },
              { onSuccess: () => setAliasName("") },
            )
          }
        >
          {createAlias.isPending && <Spinner />} Create alias
        </Button>
      </div>
      {(aliases.data ?? []).length > 0 && (
        <ul className="grid gap-1 text-sm" aria-label="Aliases">
          {aliases.data!.map((a) => (
            <li key={a.arn} className="flex items-center gap-2">
              <span className="font-medium">{a.name}</span>
              {a.version && <span className="text-muted-foreground">→ version {versionNo(a.version)}</span>}
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label={`Delete alias ${a.name}`}
                onClick={() => setDeleting(a)}
              >
                <Trash2 className="text-destructive" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(v) => !v && setDeleting(null)}
        title={`Delete alias “${deleting?.name ?? ""}”?`}
        onConfirm={() => deleteAlias.mutateAsync({ stateMachineAliasArn: deleting!.arn })}
      />
    </section>
  );
}
