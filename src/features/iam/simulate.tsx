"use client";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";

import { Spinner } from "@/components/common";
import { useTarget } from "@/components/target-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Label, Textarea } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { callOp } from "@/lib/aws-client";

import { decisionLabel, decisionVariant, splitList } from "./logic";

type Result = {
  EvaluationResults?: {
    EvalActionName?: string;
    EvalResourceName?: string;
    EvalDecision?: string;
    MatchedStatements?: { SourcePolicyId?: string }[];
  }[];
};

// "Can this role or user do this?": the emulator evaluates the identity's policies for the actions asked about.
// A read, so it is not recorded as a fixture step (callOp, not a mutation hook).
export function SimulateTab({ arn }: { arn: string }) {
  const { tid, region } = useTarget();
  const [actions, setActions] = useState("s3:GetObject\ns3:PutObject");
  const [resources, setResources] = useState("*");
  const sim = useMutation({
    mutationFn: () =>
      callOp<Result>(
        tid,
        "iam",
        "SimulatePrincipalPolicy",
        { PolicySourceArn: arn, ActionNames: splitList(actions), ResourceArns: splitList(resources) },
        region,
      ),
  });
  const rows = sim.data?.EvaluationResults ?? [];
  return (
    <div className="grid gap-4">
      <form
        className="grid gap-3 sm:max-w-xl"
        onSubmit={(e) => {
          e.preventDefault();
          sim.mutate();
        }}
      >
        <div className="grid gap-1.5">
          <Label htmlFor="iam-sim-actions">Actions</Label>
          <Textarea
            id="iam-sim-actions"
            rows={3}
            value={actions}
            onChange={(e) => setActions(e.target.value)}
            placeholder="s3:GetObject, sqs:SendMessage"
          />
          <p className="text-xs text-muted-foreground">One per line, or separated by commas.</p>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="iam-sim-resources">Resources</Label>
          <Input id="iam-sim-resources" value={resources} onChange={(e) => setResources(e.target.value)} />
          <p className="text-xs text-muted-foreground">ARNs to test against; * means any.</p>
        </div>
        <Button className="justify-self-start" disabled={splitList(actions).length === 0 || sim.isPending}>
          {sim.isPending && <Spinner />} Test access
        </Button>
      </form>
      {sim.isError && (
        <p className="text-sm text-destructive" role="alert">
          {sim.error.message}
        </p>
      )}
      {sim.data && (
        <Table>
          <THead>
            <TR>
              <TH>Action</TH>
              <TH>Resource</TH>
              <TH>Result</TH>
              <TH>Decided by</TH>
            </TR>
          </THead>
          <TBody>
            {rows.map((r) => (
              <TR key={`${r.EvalActionName}|${r.EvalResourceName}`}>
                <TD className="font-mono text-xs">{r.EvalActionName}</TD>
                <TD className="font-mono text-xs">{r.EvalResourceName}</TD>
                <TD>
                  <Badge variant={decisionVariant(r.EvalDecision)}>{decisionLabel(r.EvalDecision)}</Badge>
                </TD>
                <TD className="text-muted-foreground">
                  {[...new Set((r.MatchedStatements ?? []).map((m) => m.SourcePolicyId))].filter(Boolean).join(", ") ||
                    "—"}
                </TD>
              </TR>
            ))}
            {rows.length === 0 && (
              <TR>
                <TD colSpan={4} className="text-muted-foreground">
                  The emulator returned no result.
                </TD>
              </TR>
            )}
          </TBody>
        </Table>
      )}
    </div>
  );
}
