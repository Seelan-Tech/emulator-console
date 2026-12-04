"use client";
import { ArrowRight, CircleCheck, CircleX, Clock, Cog, GitBranch, type LucideIcon, Repeat, Rows3 } from "lucide-react";

import { serviceMeta } from "../../services";
import { ACTIONS } from "./actions";
import { KINDS, LOGIC } from "./model";

const ICON: Record<string, LucideIcon> = {
  Pass: ArrowRight,
  Wait: Clock,
  Succeed: CircleCheck,
  Fail: CircleX,
  Choice: GitBranch,
  Parallel: Rows3,
  Map: Repeat,
};

type Tile = { id: string; label: string; sub?: string; hint: string; icon: LucideIcon };
const FLOW: Tile[] = KINDS.map((k) => ({ id: k.kind, label: k.kind, hint: k.hint, icon: ICON[k.kind]! }));
const LOGIC_TILES: Tile[] = LOGIC.map((k) => ({ id: k.kind, label: k.kind, hint: k.hint, icon: ICON[k.kind]! }));
const ACTION_TILES: Tile[] = ACTIONS.map((a) => ({
  id: a.id,
  label: a.label,
  sub: a.service,
  hint: a.hint,
  icon: serviceMeta(a.serviceId)?.icon ?? Cog,
}));

// The icon of a state to add, by its id: a kind of state, or an action (the icon of its service in the side bar).
export const iconOf = (id: string): LucideIcon =>
  [...FLOW, ...LOGIC_TILES, ...ACTION_TILES].find((t) => t.id === id)?.icon ?? Cog;

// The states to add: flow states, and actions (a Task that calls a service). Drag one onto the canvas, or click one to
// pick it up and then click a "+". `armed` is the id of the picked-up one.
export function Palette({
  armed,
  onArm,
  onDrag,
}: {
  armed: string | null;
  onArm: (id: string | null) => void;
  /** A state is being dragged (true) or was let go (false): the "+" markers light up meanwhile. */
  onDrag: (dragging: boolean) => void;
}) {
  const name = [...FLOW, ...LOGIC_TILES, ...ACTION_TILES].find((t) => t.id === armed)?.label;
  const group = (title: string, tiles: Tile[]) => (
    <section aria-label={title} className="grid content-start gap-2">
      <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{title}</h3>
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-1">
        {tiles.map(({ id, label, sub, hint, icon: Icon }) => (
          <li key={id}>
            <button
              type="button"
              draggable
              aria-pressed={armed === id}
              title={hint}
              className={`flex w-full cursor-grab items-center gap-2 rounded-md border bg-background px-2.5 py-2 text-left hover:bg-accent active:cursor-grabbing ${
                armed === id ? "border-primary bg-accent" : ""
              }`}
              onClick={() => onArm(armed === id ? null : id)}
              onDragStart={(e) => {
                e.dataTransfer.setData("application/x-designer-kind", id);
                e.dataTransfer.setData("text/plain", id);
                e.dataTransfer.effectAllowed = "copy";
                onDrag(true);
              }}
              onDragEnd={() => onDrag(false)}
            >
              <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0">
                <span className="block leading-tight">{label}</span>
                {sub && <span className="block truncate text-[11px] text-muted-foreground">{sub}</span>}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
  return (
    <aside
      aria-label="Add a state"
      className="grid content-start gap-4 rounded-lg border bg-card p-3 text-sm xl:self-start"
    >
      {group("Flow", FLOW)}
      {group("Logic", LOGIC_TILES)}
      {group("Actions", ACTION_TILES)}
      <p className="text-xs text-muted-foreground" role="status">
        {armed
          ? `Click a + to add ${name}. Escape puts it down.`
          : "Drag a state onto the canvas, or click one and then a +."}
      </p>
    </aside>
  );
}
