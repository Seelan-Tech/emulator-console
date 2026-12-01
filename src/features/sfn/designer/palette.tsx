"use client";
import { ArrowRight, CircleCheck, CircleX, Clock, type LucideIcon } from "lucide-react";

import { type Kind, KINDS } from "./model";

const ICON: Record<Kind, LucideIcon> = { Pass: ArrowRight, Wait: Clock, Succeed: CircleCheck, Fail: CircleX };

// The kinds of state to add. Drag one onto a "+" on the canvas, or click one to pick it up and then click a "+".
export function Palette({
  armed,
  onArm,
  onDrag,
}: {
  armed: Kind | null;
  onArm: (kind: Kind | null) => void;
  /** A state is being dragged (true) or was let go (false): the "+" markers light up meanwhile. */
  onDrag: (dragging: boolean) => void;
}) {
  return (
    <aside
      aria-label="Add a state"
      className="grid content-start gap-2 rounded-lg border bg-card p-3 text-sm xl:self-start"
    >
      <h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Flow</h2>
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-1">
        {KINDS.map(({ kind, hint }) => {
          const Icon = ICON[kind];
          return (
            <li key={kind}>
              <button
                type="button"
                draggable
                aria-pressed={armed === kind}
                title={hint}
                className={`flex w-full cursor-grab items-center gap-2 rounded-md border bg-background px-2.5 py-2 text-left hover:bg-accent active:cursor-grabbing ${
                  armed === kind ? "border-primary bg-accent" : ""
                }`}
                onClick={() => onArm(armed === kind ? null : kind)}
                onDragStart={(e) => {
                  e.dataTransfer.setData("application/x-designer-kind", kind);
                  e.dataTransfer.setData("text/plain", kind);
                  e.dataTransfer.effectAllowed = "copy";
                  onDrag(true);
                }}
                onDragEnd={() => onDrag(false)}
              >
                <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                {kind}
              </button>
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-muted-foreground" role="status">
        {armed
          ? `Click a + to add a ${armed} state. Escape puts it down.`
          : "Drag a state onto the canvas, or click one and then a +."}
      </p>
    </aside>
  );
}
