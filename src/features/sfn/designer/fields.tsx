"use client";
import { useEffect, useState } from "react";

import { CodeEditor } from "@/components/code-editor";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

// A text field that applies its value when you leave it or press Enter. `onCommit` returns what is wrong with the
// value (and the field keeps it, to be fixed) or nothing when it was applied.
export function CommitInput({
  id,
  label,
  value,
  onCommit,
  placeholder,
  hint,
  mono = false,
  options,
}: {
  id: string;
  label: string;
  value: string;
  onCommit: (value: string) => string | void;
  placeholder?: string;
  hint?: string;
  mono?: boolean;
  /** Suggestions to pick from (the value can still be anything). */
  options?: string[];
}) {
  const [text, setText] = useState(value);
  const [error, setError] = useState<string | undefined>();
  // follows the definition when it changes from outside (undo, the Code view)
  useEffect(() => {
    setText(value);
    setError(undefined);
  }, [value]);
  const commit = () => {
    if (text === value) return;
    setError(onCommit(text) || undefined);
  };
  return (
    <div className="grid gap-1">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        value={text}
        className={mono ? "font-mono text-xs" : undefined}
        placeholder={placeholder}
        list={options?.length ? `${id}-options` : undefined}
        aria-invalid={!!error}
        aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          }
        }}
      />
      {options?.length ? (
        <datalist id={`${id}-options`}>
          {options.map((o) => (
            <option key={o} value={o} />
          ))}
        </datalist>
      ) : null}
      {error ? (
        <p id={`${id}-error`} className="text-xs text-destructive" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

// A JSON value (an object, array or any JSON) edited as text and applied with a button. `value` undefined is "not set".
export function JsonField({
  label,
  value,
  onApply,
  height = "110px",
}: {
  label: string;
  value: unknown;
  /** Receives the parsed value, or undefined to remove the field; returns what is wrong, if anything. */
  onApply: (value: unknown) => string | void;
  height?: string;
}) {
  const shown = value === undefined ? "" : JSON.stringify(value, null, 2);
  const [text, setText] = useState(shown);
  const [error, setError] = useState<string | undefined>();
  useEffect(() => {
    setText(shown);
    setError(undefined);
  }, [shown]);
  const apply = () => {
    if (!text.trim()) return setError(onApply(undefined) || undefined);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (e) {
      return setError(`Not valid JSON: ${(e as Error).message}`);
    }
    setError(onApply(parsed) || undefined);
  };
  return (
    <div className="grid gap-1">
      <Label>{label}</Label>
      <CodeEditor value={text} onChange={setText} height={height} label={label} beautify={false} wrap />
      {error && (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      )}
      <div className="flex justify-end">
        <Button type="button" size="sm" variant="outline" disabled={text === shown} onClick={apply}>
          Apply
        </Button>
      </div>
    </div>
  );
}
