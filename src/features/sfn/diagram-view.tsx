"use client";
import {
  ArrowRight,
  CircleCheck,
  CircleX,
  Clock,
  Cog,
  GitBranch,
  type LucideIcon,
  Play,
  Repeat,
  Rows3,
} from "lucide-react";
import { useId, useMemo } from "react";

import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";

import { layout, NODE_H, NODE_W } from "../flow/graph";
import { buildDiagrams, type DEdge, type Diagram, type DNode, type Path, pathThrough, START_ID } from "./diagram";
import type { StateRun } from "./history";

const ICON: Record<string, LucideIcon> = {
  Start: Play,
  Task: Cog,
  Pass: ArrowRight,
  Wait: Clock,
  Choice: GitBranch,
  Succeed: CircleCheck,
  Fail: CircleX,
  Parallel: Rows3,
  Map: Repeat,
};

const STATE_LOOK = {
  succeeded: { stroke: "stroke-success", word: "succeeded" },
  failed: { stroke: "stroke-destructive", word: "failed" },
  running: { stroke: "stroke-primary", word: "running" },
  stopped: { stroke: "stroke-warning", word: "stopped" },
} as const;

// The states of a machine drawn as boxes and arrows. With the states an execution went through, it also shows how that
// run went: the states it entered are outlined by how they ended, the lines it followed are bold, the rest is dimmed.
// `table` adds the same transitions as a table, for a screen reader and for copying a name.
export function DefinitionDiagram({
  definition,
  runs,
  table = false,
  selected,
  onSelect,
  problems,
}: {
  definition: string;
  runs?: Pick<StateRun, "name" | "status">[];
  table?: boolean;
  /** The state that is selected, and what to do when another is chosen: the boxes then work as buttons. */
  selected?: string;
  onSelect?: (name: string) => void;
  /** Names of states that have a problem: outlined in red. */
  problems?: ReadonlySet<string>;
}) {
  const diagrams = useMemo(() => buildDiagrams(definition), [definition]);
  if (!diagrams)
    return (
      <p className="text-sm text-muted-foreground">The definition is not valid JSON, so there is nothing to draw.</p>
    );
  return (
    <div className="grid min-w-0 gap-4 [&>*]:min-w-0">
      {diagrams.map((d, i) => (
        <OneDiagram
          key={`${d.title}-${i}`}
          diagram={d}
          caption={diagrams.length > 1 ? d.title : undefined}
          runs={runs}
          table={table}
          selected={selected}
          onSelect={onSelect}
          problems={problems}
        />
      ))}
    </div>
  );
}

function OneDiagram({
  diagram,
  caption,
  runs,
  table,
  selected,
  onSelect,
  problems,
}: {
  diagram: Diagram;
  caption?: string;
  runs?: Pick<StateRun, "name" | "status">[];
  table: boolean;
  selected?: string;
  onSelect?: (name: string) => void;
  problems?: ReadonlySet<string>;
}) {
  const arrow = `sfn-arrow-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const placed = useMemo(() => layout<DNode, DEdge>(diagram), [diagram]);
  const path: Path | undefined = useMemo(() => (runs ? pathThrough(diagram, runs) : undefined), [runs, diagram]);
  // a diagram of a branch the execution never reached is not dimmed state by state: it is just not visited
  const dimming = !!path && path.visited;
  const label = (id: string) => diagram.nodes.find((n) => n.id === id)?.label ?? id;
  return (
    <section aria-label={caption ?? "State machine"} className="rounded-lg border bg-card">
      {caption && <h3 className="border-b px-3 py-1.5 text-xs font-medium text-muted-foreground">{caption}</h3>}
      <div className="overflow-x-auto p-2" data-testid="sfn-diagram">
        <svg
          width={placed.width}
          height={placed.height}
          viewBox={`0 0 ${placed.width} ${placed.height}`}
          role="group"
          aria-label={`${caption ?? "State machine"} diagram. ${table ? "The same transitions are listed in the table below." : "The states below list what ran."}`}
        >
          <defs>
            <marker id={arrow} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
              <path d="M 0 0 L 10 5 L 0 10 z" fill="currentColor" />
            </marker>
          </defs>
          {placed.edges.map((e) => {
            const taken = path?.taken.has(e.id);
            return (
              <g
                key={e.id}
                className={
                  e.kind === "catch" ? "text-destructive" : taken ? "text-foreground" : "text-muted-foreground"
                }
                opacity={dimming && !taken ? 0.35 : 1}
              >
                <path
                  d={e.path}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={taken ? 2.5 : 1.5}
                  strokeDasharray={e.kind === "catch" ? "6 4" : undefined}
                  markerEnd={`url(#${arrow})`}
                />
              </g>
            );
          })}
          {placed.nodes.map((n) => (
            <StateBox
              key={n.id}
              node={n}
              status={path?.status.get(n.id)}
              dim={dimming && !path?.status.has(n.id) && n.id !== START_ID}
              selected={selected === n.id}
              problem={!!problems?.has(n.id)}
              onSelect={n.id === START_ID ? undefined : onSelect}
            />
          ))}
          {placed.edges
            .filter((e) => e.label)
            .map((e) => (
              <text
                key={e.id}
                x={e.mid.x}
                y={e.mid.y - 5}
                textAnchor="middle"
                className={`${e.kind === "catch" ? "text-destructive" : "text-muted-foreground"} fill-current text-[11px]`}
                stroke="var(--card)"
                strokeWidth={4}
                paintOrder="stroke"
              >
                {e.label}
              </text>
            ))}
        </svg>
      </div>
      {placed.isolated.length > 0 && (
        <p className="border-t px-3 py-1.5 text-xs text-muted-foreground">
          Not reachable: {placed.isolated.map((n) => n.label).join(", ")}
        </p>
      )}
      {table && (
        <div className="border-t p-2">
          <Table data-testid="sfn-transitions">
            <THead>
              <TR>
                <TH>From</TH>
                <TH>To</TH>
                <TH>When</TH>
              </TR>
            </THead>
            <TBody>
              {diagram.edges.map((e) => (
                <TR key={e.id}>
                  <TD>{label(e.from)}</TD>
                  <TD>{label(e.to)}</TD>
                  <TD className="text-muted-foreground">{e.label ?? (e.kind === "start" ? "start" : "next")}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </div>
      )}
    </section>
  );
}

function StateBox({
  node,
  status,
  dim,
  selected,
  problem,
  onSelect,
}: {
  node: DNode & { x: number; y: number };
  status?: keyof typeof STATE_LOOK;
  dim: boolean;
  selected: boolean;
  problem: boolean;
  onSelect?: (name: string) => void;
}) {
  const Icon = ICON[node.kind] ?? Cog;
  const look = status ? STATE_LOOK[status] : undefined;
  const stroke = problem ? "stroke-destructive" : selected ? "stroke-primary" : look ? look.stroke : "stroke-border";
  const interactive = onSelect
    ? {
        role: "button",
        tabIndex: 0,
        "aria-pressed": selected,
        onClick: () => onSelect(node.id),
        onKeyDown: (e: React.KeyboardEvent) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onSelect(node.id);
          }
        },
        className: "cursor-pointer outline-none focus-visible:[&>rect]:stroke-ring",
      }
    : {};
  return (
    <g transform={`translate(${node.x} ${node.y})`} opacity={dim ? 0.45 : 1} {...interactive}>
      <rect
        width={NODE_W}
        height={NODE_H}
        rx={node.kind === "Start" ? NODE_H / 2 : 8}
        className={`fill-card ${stroke}`}
        strokeWidth={problem || selected || look ? 2.5 : 1.5}
      />
      <foreignObject x={10} y={8} width={NODE_W - 20} height={NODE_H - 12}>
        <div className="flex h-full items-center gap-2 text-foreground">
          <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <div className="min-w-0">
            <div className="truncate text-sm font-medium">
              {node.label}
              {look && <span className="sr-only"> ({look.word})</span>}
              {problem && <span className="sr-only"> (has a problem)</span>}
            </div>
            {node.kind !== "Start" && (
              <div className="truncate text-[11px] text-muted-foreground">
                {node.kind}
                {node.detail ? ` · ${node.detail}` : ""}
              </div>
            )}
          </div>
        </div>
      </foreignObject>
    </g>
  );
}
