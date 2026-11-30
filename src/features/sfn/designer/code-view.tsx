"use client";
import { CodeEditor } from "@/components/code-editor";
import { Badge } from "@/components/ui/badge";
import { Label, Select } from "@/components/ui/input";

import { DefinitionDiagram } from "../diagram-view";
import { pretty, TEMPLATES } from "../logic";
import type { Diagnostic } from "./validate";

// The definition as text, with the diagram beside it and what is wrong underneath: the emulator's own diagnostics, each
// with the line it points at. Edits go in as typing, so a run of them is one step to undo.
export function CodeView({
  text,
  onChange,
  diagnostics,
  source,
  checking,
  onTemplate,
}: {
  text: string;
  onChange: (text: string) => void;
  diagnostics: Diagnostic[];
  source: "emulator" | "local";
  checking: boolean;
  /** Offered while the machine is being made: start over from a template. */
  onTemplate?: (text: string) => void;
}) {
  const problems = new Set(diagnostics.flatMap((d) => (d.severity === "ERROR" && d.state ? [d.state] : [])));
  return (
    <div className="grid min-w-0 gap-4">
      {onTemplate && (
        <div className="flex items-center gap-2">
          <Label htmlFor="designer-template" className="text-sm">
            Start from
          </Label>
          <Select
            id="designer-template"
            className="w-64"
            value=""
            onChange={(e) => {
              const t = TEMPLATES.find((x) => x.id === e.target.value);
              if (t) onTemplate(pretty(t.definition));
            }}
          >
            <option value="">Replace with a template…</option>
            {TEMPLATES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </Select>
        </div>
      )}
      <div className="grid min-w-0 gap-4 xl:grid-cols-2">
        <CodeEditor value={text} onChange={onChange} height="520px" label="State machine definition" beautify />
        <DefinitionDiagram definition={text} problems={problems} />
      </div>
      <section aria-label="Problems" data-testid="designer-problems">
        <h2 className="mb-1 flex items-center gap-2 text-sm font-semibold">
          Problems
          {checking ? (
            <span className="text-xs font-normal text-muted-foreground" role="status">
              Checking…
            </span>
          ) : (
            <span className="text-xs font-normal text-muted-foreground">
              {source === "emulator" ? "checked by the emulator" : "checked here"}
            </span>
          )}
        </h2>
        {diagnostics.length === 0 ? (
          <p className="text-sm text-muted-foreground">{checking ? "" : "None."}</p>
        ) : (
          <ul className="grid gap-1 text-sm">
            {diagnostics.map((d, i) => (
              <li key={`${i}-${d.message}`} className="flex flex-wrap items-baseline gap-x-2">
                <Badge variant={d.severity === "ERROR" ? "destructive" : "warning"}>
                  {d.severity === "ERROR" ? "Error" : "Warning"}
                </Badge>
                <span>{d.message}</span>
                {d.line !== undefined && <span className="text-xs text-muted-foreground">line {d.line}</span>}
                {d.state && <span className="text-xs text-muted-foreground">in {d.state}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
