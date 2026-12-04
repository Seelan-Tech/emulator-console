"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { CodeEditor } from "@/components/code-editor";
import { Spinner } from "@/components/common";
import { useTarget } from "@/components/target-context";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input, Label } from "@/components/ui/input";
import { useMutateOp } from "@/lib/aws-client";

import { startWarnings, suggestInput, validateName } from "./logic";

// Starts an execution. What could go wrong is said first (a definition error, a role that cannot be assumed), but the
// button stays: the emulator is the judge.
export function StartDialog(props: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  machineArn: string;
  machine: string;
  definition: string;
  role?: string;
  roleTrust: boolean | undefined;
  /** Called with the execution once started, instead of going to its page (the designer shows the run in place). */
  onStarted?: (execution: { name: string; arn: string }) => void;
}) {
  const router = useRouter();
  const { tid } = useTarget();
  const start = useMutateOp<{ executionArn: string }>("sfn", "StartExecution");
  const [input, setInput] = useState(() => suggestInput(props.definition));
  const [name, setName] = useState("");
  // each time the dialog opens it starts from what this definition's choices read
  useEffect(() => {
    if (props.open) setInput(suggestInput(props.definition));
  }, [props.open, props.definition]);
  let inputError: string | null = null;
  try {
    JSON.parse(input);
  } catch (e) {
    inputError = `The input is not valid JSON: ${(e as Error).message}`;
  }
  const nameError = name ? validateName(name, "An execution name") : null;
  const warnings = startWarnings({ definition: props.definition, roleTrust: props.roleTrust, role: props.role });

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Start execution</DialogTitle>
          <DialogDescription>Runs the state machine now with this input.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={async (e) => {
            e.preventDefault();
            await start.mutateAsync({ stateMachineArn: props.machineArn, input, ...(name ? { name } : {}) }).then(
              (r) => {
                toast.success("Execution started");
                props.onOpenChange(false);
                const started = name || r.executionArn.split(":").pop()!;
                if (props.onStarted) return props.onStarted({ name: started, arn: r.executionArn });
                // straight to the execution, which shows its states as they happen
                router.push(`/t/${tid}/sfn/${encodeURIComponent(props.machine)}/${encodeURIComponent(started)}`);
              },
              () => {},
            );
          }}
        >
          {warnings.length > 0 && (
            <ul className="grid gap-1 rounded-md border border-warning/40 bg-warning/10 p-2 text-xs text-warning-text">
              {warnings.map((w) => (
                <li key={w} role="status">
                  {w}
                </li>
              ))}
            </ul>
          )}
          <div className="grid gap-1.5">
            <Label>Input</Label>
            <CodeEditor value={input} onChange={setInput} height="140px" label="Execution input" />
            {inputError && (
              <p className="text-xs text-destructive" role="alert">
                {inputError}
              </p>
            )}
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="ex-name">Name (optional)</Label>
            <Input
              id="ex-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-invalid={!!nameError}
              placeholder="a unique id is chosen for you"
            />
            {nameError && (
              <p className="text-xs text-destructive" role="alert">
                {nameError}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => props.onOpenChange(false)}>
              Cancel
            </Button>
            <Button disabled={!!inputError || !!nameError || start.isPending}>
              {start.isPending && <Spinner />} Start
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
