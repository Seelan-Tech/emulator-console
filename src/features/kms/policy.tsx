"use client";
import { useState } from "react";

import { CodeEditor } from "@/components/code-editor";
import { Spinner } from "@/components/common";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { useMutateOp, useOp } from "@/lib/aws-client";

import { prettyDocument, statements, validateDocument } from "../iam/logic";

// Who may use the key. A key policy always needs a Principal in each statement, like a trust policy.
export function PolicyTab({ keyId, readOnly }: { keyId: string; readOnly: boolean }) {
  const get = useOp<{ Policy?: string }>(
    "kms",
    "GetKeyPolicy",
    { KeyId: keyId, PolicyName: "default" },
    { retry: false },
  );
  const put = useMutateOp("kms", "PutKeyPolicy");
  const current = prettyDocument(get.data?.Policy);
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? current;
  const error = validateDocument(text, true);
  const rows = statements(get.data?.Policy);
  if (get.isError) {
    return (
      <p className="text-sm text-destructive" role="alert">
        {get.error.message}
      </p>
    );
  }
  return (
    <div className="grid gap-4">
      {rows.length > 0 && (
        <Table>
          <THead>
            <TR>
              <TH>Effect</TH>
              <TH>Principal</TH>
              <TH>Action</TH>
            </TR>
          </THead>
          <TBody>
            {rows.map((r, i) => (
              <TR key={i}>
                <TD>{r.effect}</TD>
                <TD className="font-mono text-xs">{r.principals.join(", ") || "—"}</TD>
                <TD className="font-mono text-xs">{r.actions.join(", ")}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
      <div className="grid gap-1.5">
        <Label>Key policy</Label>
        <CodeEditor
          value={text}
          onChange={readOnly ? undefined : setDraft}
          readOnly={readOnly}
          height="260px"
          label="Key policy"
        />
        {!readOnly && error && draft !== null && <p className="text-xs text-destructive">{error}</p>}
        {!readOnly && (
          <div className="flex gap-2">
            <Button
              disabled={draft === null || draft === current || !!error || put.isPending}
              onClick={() =>
                put.mutate({ KeyId: keyId, PolicyName: "default", Policy: text }, { onSuccess: () => setDraft(null) })
              }
            >
              {put.isPending && <Spinner />} Save key policy
            </Button>
            {draft !== null && (
              <Button variant="ghost" onClick={() => setDraft(null)}>
                Discard changes
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
