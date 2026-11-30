import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";

import { useTarget } from "@/components/target-context";
import { callOp } from "@/lib/aws-client";

import { checkDefinition } from "../logic";
import { lineOfPointer, stateOfPointer } from "./locate";

export type Diagnostic = {
  severity: "ERROR" | "WARNING";
  code?: string;
  message: string;
  location?: string; // a JSON pointer
  line?: number;
  state?: string; // the state it is in
};

type Api = {
  result?: string;
  diagnostics?: { severity?: string; code?: string; message?: string; location?: string }[];
};

// The emulator's diagnostics with where they are in the text and which state they belong to.
export function fromApi(text: string, api: Api): Diagnostic[] {
  return (api.diagnostics ?? []).map((d) => ({
    severity: d.severity === "WARNING" ? "WARNING" : "ERROR",
    code: d.code,
    message: d.message ?? "Invalid definition",
    location: d.location,
    line: d.location !== undefined ? lineOfPointer(text, d.location) : undefined,
    state: stateOfPointer(d.location),
  }));
}

// Our own cheap checks in the same shape: for when the emulator cannot be asked (or text that is not JSON yet).
export function fromLocal(text: string): Diagnostic[] {
  return checkDefinition(text).map((i) => ({
    severity: i.level === "error" ? "ERROR" : "WARNING",
    message: i.message,
  }));
}

export const VALIDATE_DEBOUNCE_MS = 600;

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

// What is wrong with a definition: our own checks at once, then the emulator's word on it (ValidateStateMachineDefinition)
// a moment after typing stops. The emulator's answer replaces ours; when it cannot be asked ours stand.
export function useValidation(text: string, type: "STANDARD" | "EXPRESS") {
  const { tid, region } = useTarget();
  const debounced = useDebounced(text, VALIDATE_DEBOUNCE_MS);
  const parses = useMemo(() => {
    try {
      const v: unknown = JSON.parse(debounced);
      return !!v && typeof v === "object" && !Array.isArray(v);
    } catch {
      return false;
    }
  }, [debounced]);
  const remote = useQuery({
    queryKey: [tid, "sfn", "validate", debounced, type, region],
    enabled: parses,
    retry: false,
    staleTime: 60_000,
    queryFn: () => callOp<Api>(tid, "sfn", "ValidateStateMachineDefinition", { definition: debounced, type }, region),
  });
  const local = useMemo(() => fromLocal(text), [text]);
  const settled = debounced === text && parses && remote.isSuccess;
  const diagnostics = useMemo(
    () => (settled ? fromApi(text, remote.data) : local),
    [settled, text, remote.data, local],
  );
  return {
    diagnostics,
    source: settled ? ("emulator" as const) : ("local" as const),
    checking: debounced !== text || (parses && remote.isFetching),
  };
}
