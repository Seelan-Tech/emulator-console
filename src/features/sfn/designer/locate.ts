// Where in a JSON text a JSON pointer ("/States/A/Next") points, as a line number, and which state of a state machine
// a pointer is inside. Pure: a small scanner, not a parser, so it works on text that is only almost valid.

const unescape = (segment: string) => segment.replace(/~1/g, "/").replace(/~0/g, "~");

// The offset of the value at each path of a JSON text. Stops quietly at the first thing it cannot read.
export function pointerOffsets(text: string): Map<string, number> {
  const out = new Map<string, number>();
  let i = 0;
  const skip = () => {
    while (i < text.length && /\s/.test(text[i]!)) i++;
  };
  const str = (): string | undefined => {
    if (text[i] !== '"') return undefined;
    let j = i + 1;
    while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
    if (j >= text.length) return undefined;
    const raw = text.slice(i, j + 1);
    i = j + 1;
    try {
      return JSON.parse(raw) as string;
    } catch {
      return undefined;
    }
  };
  const value = (path: string): boolean => {
    skip();
    if (i >= text.length) return false;
    out.set(path, i);
    const c = text[i];
    if (c === "{") {
      i++;
      skip();
      if (text[i] === "}") {
        i++;
        return true;
      }
      for (;;) {
        skip();
        const key = str();
        if (key === undefined) return false;
        skip();
        if (text[i++] !== ":") return false;
        if (!value(`${path}/${key.replace(/~/g, "~0").replace(/\//g, "~1")}`)) return false;
        skip();
        if (text[i] === ",") {
          i++;
          continue;
        }
        if (text[i] === "}") {
          i++;
          return true;
        }
        return false;
      }
    }
    if (c === "[") {
      i++;
      skip();
      if (text[i] === "]") {
        i++;
        return true;
      }
      for (let n = 0; ; n++) {
        if (!value(`${path}/${n}`)) return false;
        skip();
        if (text[i] === ",") {
          i++;
          continue;
        }
        if (text[i] === "]") {
          i++;
          return true;
        }
        return false;
      }
    }
    if (c === '"') return str() !== undefined;
    const m = /^-?\d+(\.\d+)?([eE][+-]?\d+)?|^true|^false|^null/.exec(text.slice(i));
    if (!m) return false;
    i += m[0].length;
    return true;
  };
  value("");
  return out;
}

// The line (1-based) where a pointer's value starts; when the pointer is not in the text, the nearest parent that is.
export function lineOfPointer(text: string, pointer: string): number | undefined {
  const offsets = pointerOffsets(text);
  let p = pointer === "/" ? "" : pointer;
  for (;;) {
    const at = offsets.get(p);
    if (at !== undefined) return text.slice(0, at).split("\n").length;
    if (!p) return undefined;
    p = p.slice(0, p.lastIndexOf("/"));
  }
}

// The state a pointer is inside: the last `States/<name>` in it, which is right for a state in a Parallel's branch too.
export function stateOfPointer(pointer: string | undefined): string | undefined {
  if (!pointer) return undefined;
  const parts = pointer.split("/").slice(1).map(unescape);
  for (let i = parts.length - 2; i >= 0; i--) if (parts[i] === "States") return parts[i + 1];
  return undefined;
}
