"use client";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { JsonViewer } from "@/components/common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

import { stateDefinition } from "../diagram";
import { DefinitionDiagram } from "../diagram-view";
import { ACTIONS, isActionId } from "./actions";
import { Inspector } from "./inspector";
import { deleteState, type EditResult, endsWorkflow, type InsertPoint, insertState, KINDS } from "./model";
import { Palette } from "./palette";
import { RoleCheck } from "./role-check";
import type { Diagnostic } from "./validate";

const CHOICES = [
  ...KINDS.map((k) => ({ kind: k.kind, title: k.kind, hint: k.hint })),
  ...ACTIONS.map((a) => ({ kind: a.id, title: `${a.service}: ${a.label}`, hint: a.hint })),
];
const isKind = (k: string) => KINDS.some((x) => x.kind === k) || isActionId(k);

function rootNames(definition: string): string[] {
  try {
    return Object.keys((JSON.parse(definition) as { States?: object }).States ?? {});
  } catch {
    return [];
  }
}

// The state machine as a canvas to build on: add states by dropping one on a "+" (or clicking), pick a state to change
// its settings, delete it. Every change is a new definition text, so undo and the Code view see it at once. Only the
// machine's own states are edited here; the states inside a Parallel or Map are read-only until those are built.
export function DesignView({
  definition,
  diagnostics,
  onEdit,
  selected,
  onSelect: setSelected,
  roleArn = "",
}: {
  /** The role the machine runs as: checked for what its actions call. */
  roleArn?: string;
  definition: string;
  diagnostics: Diagnostic[];
  onEdit: (text: string) => void;
  /** The picked state is kept by the designer, so it stays picked when you look at the Code view and come back. */
  selected: string | undefined;
  onSelect: (name: string | undefined) => void;
}) {
  const [armed, setArmed] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [placing, setPlacing] = useState<InsertPoint | null>(null);
  const names = rootNames(definition);
  const problems = new Set(diagnostics.flatMap((d) => (d.severity === "ERROR" && d.state ? [d.state] : [])));
  const inRoot = !!selected && names.includes(selected);

  // Escape puts a picked-up state down
  useEffect(() => {
    if (!armed) return;
    const down = (e: KeyboardEvent) => e.key === "Escape" && setArmed(null);
    window.addEventListener("keydown", down);
    return () => window.removeEventListener("keydown", down);
  }, [armed]);

  // The result of an edit: the new text goes up, and the state it names is picked. Returns what went wrong.
  const apply = (r: EditResult): string | void => {
    if ("error" in r) return r.error;
    onEdit(r.text);
    if (r.name) setSelected(r.name);
  };
  const place = (at: InsertPoint, kind: string) => {
    const err = apply(insertState(definition, at, kind));
    if (err) toast.error(err);
    setArmed(null);
    setDragging(false);
    setPlacing(null);
  };
  const remove = (name: string) => {
    const r = deleteState(definition, name);
    if ("error" in r) return void toast.error(r.error);
    onEdit(r.text);
    setSelected(undefined);
  };

  const nested = selected && !inRoot ? stateDefinition(definition, selected) : undefined;
  return (
    <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_21rem] xl:grid-cols-[11.5rem_minmax(0,1fr)_21rem]">
      <div className="min-w-0 lg:col-span-2 xl:col-span-1">
        <Palette armed={armed} onArm={setArmed} onDrag={setDragging} />
      </div>
      <div className="grid min-w-0 content-start gap-3">
        <RoleCheck definition={definition} roleArn={roleArn} />
        <DefinitionDiagram
          definition={definition}
          selected={selected}
          onSelect={setSelected}
          problems={problems}
          editing={{
            armed: armed !== null || dragging,
            onInsert: (at) => (armed ? place(at, armed) : setPlacing(at)),
            onDropKind: (at, kind) => (isKind(kind) ? place(at, kind) : undefined),
          }}
        />
      </div>
      <aside aria-label="State" className="min-w-0 rounded-lg border bg-card p-3 text-sm lg:self-start">
        {inRoot ? (
          <Inspector
            text={definition}
            name={selected}
            apply={apply}
            onDelete={() => remove(selected)}
            diagnostics={diagnostics}
          />
        ) : nested !== undefined ? (
          <div className="grid gap-2">
            <div className="flex items-center gap-2">
              <h2 className="truncate font-semibold">{selected}</h2>
              <Badge variant="outline">{(nested as { Type?: string }).Type}</Badge>
            </div>
            <p className="text-muted-foreground">
              This state is inside a Parallel or Map. Its branch is edited in the Code view for now.
            </p>
            <JsonViewer value={nested} />
          </div>
        ) : (
          <p className="text-muted-foreground">
            Select a state to change it. Add one by dragging a state from the left onto a +, or click a + on a line.
          </p>
        )}
      </aside>

      <Dialog open={placing !== null} onOpenChange={(v) => !v && setPlacing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add a state</DialogTitle>
            <DialogDescription>
              {placing?.before === undefined && placing?.after
                ? "It goes after this state."
                : "It goes on this line, between the two states."}
            </DialogDescription>
          </DialogHeader>
          <ul className="grid max-h-[60vh] gap-2 overflow-y-auto">
            {CHOICES.map(({ kind, title, hint }) => {
              const blocked = endsWorkflow(kind) && placing?.before !== undefined;
              return (
                <li key={kind}>
                  <Button
                    type="button"
                    variant="outline"
                    className="h-auto w-full justify-start py-2 text-left"
                    disabled={blocked}
                    onClick={() => place(placing!, kind)}
                  >
                    <span>
                      <span className="block font-medium">{title}</span>
                      <span className="block text-xs font-normal text-muted-foreground">
                        {blocked ? `${title} ends the workflow: add it after the last state` : hint}
                      </span>
                    </span>
                  </Button>
                </li>
              );
            })}
          </ul>
        </DialogContent>
      </Dialog>
    </div>
  );
}
