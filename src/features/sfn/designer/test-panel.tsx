"use client";
import { useState } from "react";

import { CodeEditor } from "@/components/code-editor";
import { JsonViewer, Spinner } from "@/components/common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/input";
import { useMutateOp } from "@/lib/aws-client";

import { explainFailure, parsedOrText } from "../history";
import { inspectionSteps, STATUS_LOOK, testInput, testRequest, type TestResult } from "./test-state";

function Value({ text }: { text: string }) {
  const v = parsedOrText(text);
  return v && "json" in v ? <JsonViewer value={v.json} /> : <p className="font-mono text-xs break-words">{text}</p>;
}

// Runs the picked state alone with an input you give it (the emulator's TestState) and shows what came out, where the
// workflow goes next, why it failed, and what the input became at each step. It tests the state as it is now, unsaved
// changes included, so a change can be tried before it is saved.
export function TestPanel({
  text,
  name,
  roleArn,
  lastRunInput,
}: {
  text: string;
  name: string;
  roleArn: string;
  /** What the state got in the last run shown on the canvas, to try again with. */
  lastRunInput?: string;
}) {
  const test = useMutateOp<TestResult, Record<string, unknown>>("sfn", "TestState", {
    record: false,
    invalidate: [],
    silentError: true,
  });
  const [input, setInput] = useState(() => testInput(text, name));
  const [result, setResult] = useState<TestResult | undefined>();
  const [problem, setProblem] = useState<string | undefined>();
  let inputError: string | undefined;
  try {
    JSON.parse(input);
  } catch (e) {
    inputError = `The input is not valid JSON: ${(e as Error).message}`;
  }
  const request = testRequest(text, name, roleArn, input);

  async function run() {
    if (!request) return;
    setResult(undefined);
    setProblem(undefined);
    await test.mutateAsync(request).then(setResult, (e: Error) => setProblem(e.message));
  }
  const look = result?.status ? STATUS_LOOK[result.status] : undefined;
  const hint =
    result?.status === "FAILED" ? explainFailure({ error: result.error, cause: result.cause }, name) : undefined;
  const steps = inspectionSteps(result?.inspectionData);

  return (
    <div className="grid gap-3">
      <p className="text-xs text-muted-foreground">
        Runs this state alone with the input below, as it is now (unsaved changes included), and shows what comes out.
      </p>
      <div className="grid gap-1">
        <Label>Input</Label>
        <CodeEditor value={input} onChange={setInput} height="110px" label="Test input" beautify={false} wrap />
        {inputError && (
          <p className="text-xs text-destructive" role="alert">
            {inputError}
          </p>
        )}
        {lastRunInput !== undefined && lastRunInput !== input && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="justify-self-start"
            onClick={() => setInput(lastRunInput)}
          >
            Use the input from the last run
          </Button>
        )}
      </div>
      <Button
        type="button"
        variant="outline"
        disabled={!!inputError || !request || test.isPending}
        onClick={() => void run()}
      >
        {test.isPending && <Spinner />} Test state
      </Button>
      {problem && (
        <p className="text-sm text-destructive" role="alert">
          {problem}
        </p>
      )}
      {result && (
        <section aria-label="Test result" className="grid gap-2 rounded-md border p-2">
          <div className="flex flex-wrap items-center gap-2">
            {look ? (
              <Badge variant={look.variant}>{result.status}</Badge>
            ) : (
              result.status && <Badge variant="outline">{result.status}</Badge>
            )}
            {look && <span className="text-sm">{look.words}.</span>}
          </div>
          {result.nextState ? (
            <p className="text-sm">
              Goes next to <strong>{result.nextState}</strong>.
            </p>
          ) : result.status === "SUCCEEDED" ? (
            <p className="text-sm text-muted-foreground">Nothing comes after it: the workflow ends here.</p>
          ) : null}
          {(result.error || result.cause) && (
            <div className="rounded-md border border-destructive/30 bg-destructive/10 p-2 text-sm">
              {result.error && <p className="font-semibold text-destructive-text">{result.error}</p>}
              {result.cause && <p className="mt-1 font-mono text-xs break-words">{result.cause}</p>}
              {hint && <p className="mt-2">{hint}</p>}
            </div>
          )}
          {result.output !== undefined && (
            <div className="grid gap-1">
              <h3 className="text-xs font-semibold">Output</h3>
              <Value text={result.output} />
            </div>
          )}
          {steps.length > 0 && (
            <details className="text-sm">
              <summary className="cursor-pointer text-xs font-semibold">Steps ({steps.length})</summary>
              <ol className="mt-2 grid gap-2">
                {steps.map((s) => (
                  <li key={s.label} className="grid gap-1">
                    <span className="text-xs text-muted-foreground">{s.label}</span>
                    <Value text={s.value} />
                  </li>
                ))}
              </ol>
            </details>
          )}
        </section>
      )}
    </div>
  );
}
