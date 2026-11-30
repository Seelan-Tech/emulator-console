"use client";
import { useQuery } from "@tanstack/react-query";
import { Play, Save } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { CodeEditor } from "@/components/code-editor";
import { CopyButton, EmptyState, PageHeader, Spinner } from "@/components/common";
import { useTarget } from "@/components/target-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { callOp, useMutateOp } from "@/lib/aws-client";

import { DefinitionDiagram } from "./diagram-view";
import { checkDefinition, roleName, statusVariant, taskTargets } from "./logic";
import { when } from "./machines";
import { useRoleTrust } from "./roles";
import { StartDialog } from "./start-dialog";

type Described = {
  stateMachineArn: string;
  name: string;
  status?: string;
  type?: string;
  definition: string;
  roleArn?: string;
  creationDate?: string;
};
type Execution = { executionArn: string; name: string; status: string; startDate?: string; stopDate?: string };

export function StateMachineView({ machine }: { machine: string }) {
  const { tid, region } = useTarget();
  const base = `/t/${tid}/sfn`;
  const detail = useQuery({
    queryKey: [tid, "sfn", "machine", machine, region],
    queryFn: async (): Promise<Described | null> => {
      let token: string | undefined;
      for (let page = 0; page < 20; page++) {
        const r = await callOp<{ stateMachines?: { name: string; stateMachineArn: string }[]; nextToken?: string }>(
          tid,
          "sfn",
          "ListStateMachines",
          token ? { nextToken: token } : {},
          region,
        );
        const hit = r.stateMachines?.find((m) => m.name === machine);
        if (hit)
          return callOp<Described>(
            tid,
            "sfn",
            "DescribeStateMachine",
            { stateMachineArn: hit.stateMachineArn },
            region,
          );
        token = r.nextToken;
        if (!token) break;
      }
      return null;
    },
  });
  const m = detail.data;
  const trust = useRoleTrust(m?.roleArn);
  const [starting, setStarting] = useState(false);

  return (
    <div className="mx-auto w-full max-w-5xl p-6">
      <PageHeader
        title={machine}
        description={<span className="text-xs">A state machine and its executions.</span>}
        actions={
          m && (
            <Button onClick={() => setStarting(true)}>
              <Play /> Start execution
            </Button>
          )
        }
      >
        <Link href={base} className="mb-1 inline-block text-sm text-muted-foreground hover:text-foreground">
          ← State machines
        </Link>
      </PageHeader>
      {detail.isLoading ? (
        <Skeleton className="h-40" />
      ) : detail.isError ? (
        <p className="text-sm text-destructive" role="alert">
          {detail.error.message}
        </p>
      ) : !m ? (
        <EmptyState title="No such state machine" description={`“${machine}” does not exist in this region.`} />
      ) : (
        <>
          <dl className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-1 text-sm">
            <div className="flex items-center gap-2">
              <dt className="text-muted-foreground">Type</dt>
              <dd>
                <Badge variant="outline">{m.type === "EXPRESS" ? "Express" : "Standard"}</Badge>
              </dd>
            </div>
            <div className="flex items-center gap-2">
              <dt className="text-muted-foreground">Role</dt>
              <dd className="flex items-center gap-1.5">
                <span className="font-mono text-xs">{m.roleArn ? roleName(m.roleArn) : "—"}</span>
                {trust.data === true && <Badge variant="success">Step Functions can use it</Badge>}
                {trust.data === false && <Badge variant="warning">Step Functions cannot assume it</Badge>}
              </dd>
            </div>
            <div className="flex items-center gap-2">
              <dt className="text-muted-foreground">ARN</dt>
              <dd className="flex items-center gap-1">
                <span className="max-w-sm truncate font-mono text-xs">{m.stateMachineArn}</span>
                <CopyButton value={m.stateMachineArn} label="Copy ARN" />
              </dd>
            </div>
          </dl>
          {trust.data === false && taskTargets(m.definition).length > 0 && (
            <p className="mb-4 text-sm text-warning-text" role="status">
              The role does not trust <code>states.amazonaws.com</code>, so the Task states in this machine will fail
              with “not authorized to assume the provided role”. Add that principal to the role&apos;s trust policy.
            </p>
          )}
          <Tabs defaultValue="executions">
            <TabsList>
              <TabsTrigger value="executions">Executions</TabsTrigger>
              <TabsTrigger value="diagram">Diagram</TabsTrigger>
              <TabsTrigger value="definition">Definition</TabsTrigger>
            </TabsList>
            <TabsContent value="executions">
              <Executions machine={m} onStart={() => setStarting(true)} />
            </TabsContent>
            <TabsContent value="diagram">
              <DefinitionDiagram definition={m.definition} table />
            </TabsContent>
            <TabsContent value="definition">
              <Definition machine={m} />
            </TabsContent>
          </Tabs>
          <StartDialog
            open={starting}
            onOpenChange={setStarting}
            machineArn={m.stateMachineArn}
            machine={m.name}
            definition={m.definition}
            role={m.roleArn}
            roleTrust={trust.data}
          />
        </>
      )}
    </div>
  );
}

function Definition({ machine }: { machine: Described }) {
  const save = useMutateOp("sfn", "UpdateStateMachine");
  const [text, setText] = useState(machine.definition);
  useEffect(() => setText(machine.definition), [machine.definition]);
  const issues = checkDefinition(text);
  const errors = issues.filter((i) => i.level === "error");
  return (
    <div className="grid gap-2">
      <CodeEditor value={text} onChange={setText} height="360px" label="State machine definition" />
      {issues.map((i) => (
        <p
          key={i.message}
          className={`text-xs ${i.level === "error" ? "text-destructive" : "text-warning-text"}`}
          role={i.level === "error" ? "alert" : "status"}
        >
          {i.message}
        </p>
      ))}
      <div className="flex justify-end">
        <Button
          disabled={text === machine.definition || errors.length > 0 || save.isPending}
          onClick={() =>
            save.mutate(
              { stateMachineArn: machine.stateMachineArn, definition: text },
              { onSuccess: () => toast.success("Definition saved") },
            )
          }
        >
          {save.isPending ? <Spinner /> : <Save />} Save definition
        </Button>
      </div>
    </div>
  );
}

function Executions({ machine, onStart }: { machine: Described; onStart: () => void }) {
  const { tid, region } = useTarget();
  const express = machine.type === "EXPRESS";
  const list = useQuery({
    queryKey: [tid, "sfn", "executions", machine.stateMachineArn, region],
    enabled: !express,
    queryFn: async () =>
      (
        await callOp<{ executions?: Execution[] }>(
          tid,
          "sfn",
          "ListExecutions",
          { stateMachineArn: machine.stateMachineArn, maxResults: 50 },
          region,
        )
      ).executions ?? [],
    // a running execution is watched until it finishes
    refetchInterval: (q) => (q.state.data?.some((e) => e.status === "RUNNING") ? 2000 : false),
  });
  if (express)
    return (
      <EmptyState
        title="Express executions are not kept"
        description="Express state machines run without a stored history: start one and read its output, or send its logs to CloudWatch Logs."
      />
    );
  if (list.isLoading) return <Skeleton className="h-24" />;
  if (list.isError)
    return (
      <p className="text-sm text-destructive" role="alert">
        {list.error.message}
      </p>
    );
  if (list.data!.length === 0)
    return (
      <EmptyState
        title="No executions yet"
        description="Start one with an input and watch it run."
        action={
          <Button onClick={onStart}>
            <Play /> Start execution
          </Button>
        }
      />
    );
  return (
    <Table>
      <THead>
        <TR>
          <TH>Execution</TH>
          <TH>Status</TH>
          <TH>Started</TH>
          <TH>Finished</TH>
        </TR>
      </THead>
      <TBody>
        {list.data!.map((e) => (
          <TR key={e.executionArn}>
            <TD className="font-mono text-xs">
              <Link
                className="text-primary hover:underline"
                href={`/t/${tid}/sfn/${encodeURIComponent(machine.name)}/${encodeURIComponent(e.name)}`}
              >
                {e.name}
              </Link>
            </TD>
            <TD>
              <Badge variant={statusVariant(e.status)}>{e.status}</Badge>
            </TD>
            <TD className="text-muted-foreground">{when(e.startDate)}</TD>
            <TD className="text-muted-foreground">{when(e.stopDate) || "—"}</TD>
          </TR>
        ))}
      </TBody>
    </Table>
  );
}
