"use client";
import { useQuery } from "@tanstack/react-query";
import { Play, Redo2, Undo2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useReducer, useState } from "react";
import { toast } from "sonner";

import { ConfirmDialog, EmptyState, PageHeader, Spinner } from "@/components/common";
import { useTarget } from "@/components/target-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { callOp, useMutateOp, useRunOp } from "@/lib/aws-client";

import { pretty, TEMPLATES } from "../logic";
import { type Described, useMachine } from "../machine";
import { useRoleTrust } from "../roles";
import { StartDialog } from "../start-dialog";
import { CodeView } from "./code-view";
import {
  type Config,
  configOf,
  configProblems,
  createInput,
  hasChanges,
  newConfig,
  savePlan,
  type Tag,
} from "./config";
import { ConfigView } from "./config-view";
import { DesignView } from "./design-view";
import { editHistory, startEditing } from "./edit-history";
import { type Run, RunPanel, useRunData } from "./run-panel";
import { fromLocal, useValidation } from "./validate";

// The designer of a state machine: Design, Code and Config views of one definition and its settings, with undo and
// redo and one Save. With no machine name it makes a new one.
export function Designer({ machine }: { machine?: string }) {
  const { tid, region } = useTarget();
  const existing = useMachine(machine ?? "", !!machine);
  const arn = existing.data?.stateMachineArn;
  const tags = useQuery({
    queryKey: [tid, "sfn", "tags", arn, region],
    enabled: !!arn,
    queryFn: async (): Promise<Tag[]> =>
      (await callOp<{ tags?: Tag[] }>(tid, "sfn", "ListTagsForResource", { resourceArn: arn }, region)).tags ?? [],
  });
  const base = `/t/${tid}/sfn`;
  if (machine && (existing.isLoading || (arn && tags.isLoading)))
    return (
      <Shell title={machine} back={base}>
        <Skeleton className="h-64" />
      </Shell>
    );
  if (machine && existing.isError)
    return (
      <Shell title={machine} back={base}>
        <p className="text-sm text-destructive" role="alert">
          {existing.error.message}
        </p>
      </Shell>
    );
  if (machine && !existing.data)
    return (
      <Shell title={machine} back={base}>
        <EmptyState title="No such state machine" description={`“${machine}” does not exist in this region.`} />
      </Shell>
    );
  return <Body key={arn ?? "new"} existing={existing.data ?? undefined} tags={tags.data ?? []} />;
}

function Shell({ title, back, children }: { title: string; back: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-7xl p-6">
      <PageHeader title={title}>
        <Link href={back} className="mb-1 inline-block text-sm text-muted-foreground hover:text-foreground">
          ← State machines
        </Link>
      </PageHeader>
      {children}
    </div>
  );
}

function Body({ existing, tags }: { existing?: Described; tags: Tag[] }) {
  const { tid } = useTarget();
  const router = useRouter();
  const run = useRunOp();
  const create = useMutateOp("sfn", "CreateStateMachine");
  const isNew = !existing;
  const originalConfig = existing ? configOf(existing, tags) : newConfig();
  const firstText = existing?.definition ?? pretty(TEMPLATES[0]!.definition);
  const [h, dispatch] = useReducer(editHistory, firstText, startEditing);
  const [draft, setDraft] = useState<Config>(originalConfig);
  const [view, setView] = useState(isNew ? "code" : "design");
  const [picked, setPicked] = useState<string | undefined>();
  const [saving, setSaving] = useState(false);
  const [leaving, setLeaving] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [lastRun, setLastRun] = useState<Run | null>(null);

  const trust = useRoleTrust(existing?.roleArn);
  const runData = useRunData(existing?.stateMachineArn, lastRun);
  const validation = useValidation(h.present, draft.type);
  const blocking = fromLocal(h.present).filter((d) => d.severity === "ERROR");
  const settingsProblems = configProblems(draft, { isNew });
  const plan = existing
    ? savePlan(
        existing.stateMachineArn,
        { config: originalConfig, definition: h.saved },
        { config: draft, definition: h.present },
      )
    : undefined;
  const dirty = plan ? hasChanges(plan) : isNew && (h.past.length > 0 || h.present !== firstText || draft.name !== "");
  const canSave = (isNew || dirty) && blocking.length === 0 && settingsProblems.length === 0 && !saving;
  const errors = validation.diagnostics.filter((d) => d.severity === "ERROR").length;

  // leaving with unsaved changes asks first
  useEffect(() => {
    if (!dirty) return;
    const guard = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [dirty]);

  async function save() {
    setSaving(true);
    try {
      if (!existing) {
        await create.mutateAsync(createInput(draft, h.present));
        toast.success(`Created ${draft.name}`);
        router.replace(`/t/${tid}/sfn-designer/${encodeURIComponent(draft.name)}`);
        return;
      }
      const p = plan!;
      if (p.update) await run("sfn", "UpdateStateMachine", p.update);
      dispatch({ type: "saved", text: h.present });
      const resourceArn = existing.stateMachineArn;
      if (p.tagsToAdd.length) await run("sfn", "TagResource", { resourceArn, tags: p.tagsToAdd });
      if (p.tagsToRemove.length) await run("sfn", "UntagResource", { resourceArn, tagKeys: p.tagsToRemove });
      toast.success("Saved");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const back = existing ? `/t/${tid}/sfn/${encodeURIComponent(existing.name)}` : `/t/${tid}/sfn`;
  return (
    <div className="mx-auto w-full max-w-7xl p-6">
      <PageHeader
        title={existing ? existing.name : "New state machine"}
        description={<span className="text-xs">Design, Code and Config views of one state machine.</span>}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {dirty && (
              <Badge variant="warning" role="status">
                Unsaved changes
              </Badge>
            )}
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Undo"
              disabled={h.past.length === 0}
              onClick={() => dispatch({ type: "undo" })}
            >
              <Undo2 />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Redo"
              disabled={h.future.length === 0}
              onClick={() => dispatch({ type: "redo" })}
            >
              <Redo2 />
            </Button>
            {existing && (
              <Button
                variant="outline"
                disabled={dirty || blocking.length > 0}
                title={dirty ? "Save first: a run uses the saved definition" : undefined}
                onClick={() => setStarting(true)}
              >
                <Play /> Run
              </Button>
            )}
            {existing && (
              <Button
                variant="outline"
                disabled={!dirty || saving}
                onClick={() => {
                  dispatch({ type: "reset", text: h.saved });
                  setDraft(originalConfig);
                }}
              >
                Discard
              </Button>
            )}
            <Button disabled={!canSave} onClick={() => void save()}>
              {saving && <Spinner />} {isNew ? "Create" : "Save"}
            </Button>
          </div>
        }
      >
        <Link
          href={back}
          onClick={(e) => {
            if (dirty) {
              e.preventDefault();
              setLeaving(back);
            }
          }}
          className="mb-1 inline-block text-sm text-muted-foreground hover:text-foreground"
        >
          ← {existing ? existing.name : "State machines"}
        </Link>
      </PageHeader>
      <div className="mb-3 flex items-center gap-2 text-sm" aria-live="polite">
        {validation.checking ? (
          <span className="text-muted-foreground">Checking…</span>
        ) : errors > 0 ? (
          <Badge variant="destructive">
            {errors} {errors === 1 ? "problem" : "problems"}
          </Badge>
        ) : (
          <Badge variant="success">No problems</Badge>
        )}
      </div>
      <Tabs value={view} onValueChange={setView}>
        <TabsList>
          <TabsTrigger value="design">Design</TabsTrigger>
          <TabsTrigger value="code">Code</TabsTrigger>
          <TabsTrigger value="config">Config</TabsTrigger>
        </TabsList>
        <TabsContent value="design">
          <DesignView
            definition={h.present}
            diagnostics={validation.diagnostics}
            onEdit={(text) => dispatch({ type: "edit", text, at: Date.now() })}
            selected={picked}
            onSelect={setPicked}
            roleArn={draft.roleArn}
            runs={lastRun && lastRun.definition === h.present ? runData.timeline?.states : undefined}
            runPanel={
              lastRun &&
              existing && (
                <RunPanel
                  machine={existing.name}
                  run={lastRun}
                  data={runData}
                  hidden={lastRun.definition !== h.present}
                  onClear={() => setLastRun(null)}
                />
              )
            }
          />
        </TabsContent>
        <TabsContent value="code">
          <CodeView
            text={h.present}
            onChange={(text) => dispatch({ type: "edit", text, at: Date.now(), typing: true })}
            diagnostics={validation.diagnostics}
            source={validation.source}
            checking={validation.checking}
            onTemplate={isNew ? (text) => dispatch({ type: "edit", text, at: Date.now() }) : undefined}
          />
        </TabsContent>
        <TabsContent value="config">
          <ConfigView
            config={draft}
            onChange={setDraft}
            existing={existing}
            problems={settingsProblems}
            unsaved={dirty}
          />
        </TabsContent>
      </Tabs>
      {existing && (
        <StartDialog
          open={starting}
          onOpenChange={setStarting}
          machineArn={existing.stateMachineArn}
          machine={existing.name}
          definition={h.saved}
          role={existing.roleArn}
          roleTrust={trust.data}
          onStarted={(e) => {
            setLastRun({ name: e.name, arn: e.arn, definition: h.saved });
            setView("design");
          }}
        />
      )}
      <ConfirmDialog
        open={leaving !== null}
        onOpenChange={(v) => !v && setLeaving(null)}
        title="Discard unsaved changes?"
        description="What you changed in the designer is lost."
        confirmLabel="Discard"
        onConfirm={() => router.push(leaving!)}
      />
    </div>
  );
}
