// The text being edited with undo and redo. Pure: the reducer takes the time, so tests do not wait.

export type EditHistory = {
  past: string[];
  present: string;
  future: string[];
  saved: string; // what is stored, to tell whether anything changed
  lastAt: number; // when the last typing edit was made
  typing: boolean; // was the last change one of a run of typing
};

export type EditAction =
  | { type: "edit"; text: string; at: number; typing?: boolean }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "saved"; text: string }
  | { type: "reset"; text: string };

// Typing edits within this many milliseconds of each other are one step to undo, not one per key.
export const TYPING_GROUP_MS = 1000;
export const HISTORY_LIMIT = 200;

export const startEditing = (text: string): EditHistory => ({
  past: [],
  present: text,
  future: [],
  saved: text,
  lastAt: 0,
  typing: false,
});

export function editHistory(h: EditHistory, a: EditAction): EditHistory {
  switch (a.type) {
    case "edit": {
      if (a.text === h.present) return h;
      const together = !!a.typing && h.typing && a.at - h.lastAt < TYPING_GROUP_MS;
      return {
        ...h,
        past: together ? h.past : [...h.past, h.present].slice(-HISTORY_LIMIT),
        present: a.text,
        future: [],
        lastAt: a.at,
        typing: !!a.typing,
      };
    }
    case "undo": {
      if (h.past.length === 0) return h;
      return {
        ...h,
        past: h.past.slice(0, -1),
        present: h.past[h.past.length - 1]!,
        future: [h.present, ...h.future],
        typing: false,
      };
    }
    case "redo": {
      if (h.future.length === 0) return h;
      return {
        ...h,
        past: [...h.past, h.present],
        present: h.future[0]!,
        future: h.future.slice(1),
        typing: false,
      };
    }
    case "saved":
      return { ...h, saved: a.text };
    case "reset":
      return startEditing(a.text);
  }
}

export const isDirty = (h: EditHistory) => h.present !== h.saved;
