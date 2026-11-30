"use client";
import { useState } from "react";

import { JsonViewer } from "@/components/common";
import { Badge } from "@/components/ui/badge";

import { stateDefinition } from "../diagram";
import { DefinitionDiagram } from "../diagram-view";
import type { Diagnostic } from "./validate";

// The state machine as a canvas: pick a state to see its definition and what is wrong with it. (Changing the workflow
// here comes next; until then the Code view is where it is edited, and the canvas follows.)
export function DesignView({ definition, diagnostics }: { definition: string; diagnostics: Diagnostic[] }) {
  const [selected, setSelected] = useState<string | undefined>();
  const problems = new Set(diagnostics.flatMap((d) => (d.severity === "ERROR" && d.state ? [d.state] : [])));
  const state = selected ? stateDefinition(definition, selected) : undefined;
  const kind = (state as { Type?: string } | undefined)?.Type;
  const own = diagnostics.filter((d) => d.state === selected);
  return (
    <div className="grid min-w-0 gap-4 lg:grid-cols-[1fr_22rem]">
      <DefinitionDiagram definition={definition} selected={selected} onSelect={setSelected} problems={problems} />
      <aside aria-label="State" className="min-w-0 rounded-lg border bg-card p-3 text-sm lg:self-start">
        {state === undefined ? (
          <p className="text-muted-foreground">
            Select a state to see its definition. Edit the workflow in the Code view: the canvas follows it.
          </p>
        ) : (
          <div className="grid gap-2">
            <div className="flex items-center gap-2">
              <h2 className="truncate font-semibold">{selected}</h2>
              {kind && <Badge variant="outline">{kind}</Badge>}
            </div>
            {own.map((d) => (
              <p
                key={`${d.code}-${d.message}`}
                className={d.severity === "ERROR" ? "text-destructive" : "text-warning-text"}
                role="status"
              >
                {d.message}
              </p>
            ))}
            <JsonViewer value={state} />
          </div>
        )}
      </aside>
    </div>
  );
}
