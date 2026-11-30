"use client";
import { useQuery } from "@tanstack/react-query";
import { Plus, Trash2, Workflow } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { CodeEditor } from "@/components/code-editor";
import { ConfirmDialog, EmptyState, PageHeader, Spinner } from "@/components/common";
import { useTarget } from "@/components/target-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input, Label, Select } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { callOp, useMutateOp } from "@/lib/aws-client";

import {
  checkDefinition,
  pretty,
  ROLE_POLICY_NAME,
  ROLE_TASK_POLICY,
  STATES_TRUST_POLICY,
  statusVariant,
  TEMPLATES,
  validateName,
} from "./logic";
import { useRoles } from "./roles";

export type Machine = { stateMachineArn: string; name: string; type?: string; creationDate?: string };
type Row = Machine & { last?: string };

export const when = (v: string | number | undefined) => (v === undefined ? "" : new Date(v).toLocaleString());

export function StateMachines() {
  const { tid, region } = useTarget();
  const base = `/t/${tid}/sfn`;
  // The latest execution of each machine: one call per machine, sequentially (the emulator drops bursts).
  const machines = useQuery({
    queryKey: [tid, "sfn", "machines", region],
    queryFn: async (): Promise<Row[]> => {
      const found: Machine[] = [];
      let token: string | undefined;
      for (let page = 0; page < 20; page++) {
        const r = await callOp<{ stateMachines?: Machine[]; nextToken?: string }>(
          tid,
          "sfn",
          "ListStateMachines",
          token ? { nextToken: token } : {},
          region,
        );
        found.push(...(r.stateMachines ?? []));
        token = r.nextToken;
        if (!token) break;
      }
      const rows: Row[] = [];
      for (const m of found.sort((a, b) => a.name.localeCompare(b.name))) {
        let last: string | undefined;
        if (m.type !== "EXPRESS") {
          try {
            const { executions = [] } = await callOp<{ executions?: { status: string }[] }>(
              tid,
              "sfn",
              "ListExecutions",
              { stateMachineArn: m.stateMachineArn, maxResults: 1 },
              region,
            );
            last = executions[0]?.status;
          } catch {
            // a machine whose executions cannot be listed is still listed
          }
        }
        rows.push({ ...m, last });
      }
      return rows;
    },
  });
  const del = useMutateOp("sfn", "DeleteStateMachine");
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<Row | null>(null);

  return (
    <div className="mx-auto w-full max-w-5xl p-6">
      <PageHeader
        title="Step Functions"
        description="State machines: define a workflow, start executions and see how they went."
        actions={
          <Button onClick={() => setCreating(true)}>
            <Plus /> Create state machine
          </Button>
        }
      />
      {machines.isLoading ? (
        <div className="grid gap-2">
          {[0, 1].map((i) => (
            <Skeleton key={i} className="h-10" />
          ))}
        </div>
      ) : machines.isError ? (
        <p className="text-sm text-destructive" role="alert">
          {machines.error.message}
        </p>
      ) : machines.data!.length === 0 ? (
        <EmptyState
          icon={<Workflow />}
          title="No state machines yet"
          description="A state machine is a workflow of steps: pass data along, wait, choose, call a function or queue. Create one from a template and start an execution."
          action={
            <Button onClick={() => setCreating(true)}>
              <Plus /> Create state machine
            </Button>
          }
        />
      ) : (
        <Table>
          <THead>
            <TR>
              <TH>Name</TH>
              <TH>Type</TH>
              <TH>Created</TH>
              <TH>Last execution</TH>
              <TH className="text-right">Actions</TH>
            </TR>
          </THead>
          <TBody>
            {machines.data!.map((m) => (
              <TR key={m.stateMachineArn}>
                <TD>
                  <Link
                    className="font-medium text-primary hover:underline"
                    href={`${base}/${encodeURIComponent(m.name)}`}
                  >
                    {m.name}
                  </Link>
                </TD>
                <TD>
                  <Badge variant="outline">{m.type === "EXPRESS" ? "Express" : "Standard"}</Badge>
                </TD>
                <TD className="text-muted-foreground">{when(m.creationDate)}</TD>
                <TD>{m.last ? <Badge variant={statusVariant(m.last)}>{m.last}</Badge> : "—"}</TD>
                <TD className="text-right">
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Delete state machine ${m.name}`}
                    onClick={() => setDeleting(m)}
                  >
                    <Trash2 className="text-destructive" />
                  </Button>
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}

      <CreateDialog open={creating} onOpenChange={setCreating} />
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(v) => !v && setDeleting(null)}
        title={`Delete state machine “${deleting?.name ?? ""}”?`}
        description="Running executions are stopped."
        typeToConfirm={deleting?.name}
        onConfirm={() => del.mutateAsync({ stateMachineArn: deleting!.stateMachineArn })}
      />
    </div>
  );
}

function CreateDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const { tid } = useTarget();
  const router = useRouter();
  const create = useMutateOp<{ stateMachineArn: string }>("sfn", "CreateStateMachine");
  const createRole = useMutateOp<{ Role?: { Arn: string } }>("iam", "CreateRole");
  const putPolicy = useMutateOp("iam", "PutRolePolicy");
  const roles = useRoles();
  const [name, setName] = useState("");
  const [type, setType] = useState("STANDARD");
  const [template, setTemplate] = useState(TEMPLATES[0]!.id);
  const [definition, setDefinition] = useState(pretty(TEMPLATES[0]!.definition));
  const [role, setRole] = useState("");
  const nameError = name ? validateName(name) : null;
  const errors = checkDefinition(definition).filter((i) => i.level === "error");
  const usable = (roles.data ?? []).filter((r) => r.trust === true);
  const hidden = (roles.data ?? []).length - usable.length;

  async function makeRole() {
    const RoleName = `${name || "StateMachine"}-role`.replace(/[^\w+=,.@-]/g, "-");
    await createRole
      .mutateAsync({ RoleName, AssumeRolePolicyDocument: STATES_TRUST_POLICY })
      // the trust lets Step Functions use the role; the policy lets its Task states call the services they call
      .then(async (r) => {
        await putPolicy.mutateAsync({ RoleName, PolicyName: ROLE_POLICY_NAME, PolicyDocument: ROLE_TASK_POLICY });
        if (r.Role?.Arn) setRole(r.Role.Arn);
        toast.success(`Created role ${RoleName}`);
      })
      .catch(() => {});
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Create state machine</DialogTitle>
          <DialogDescription>Start from a template and change the definition as you like.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={async (e) => {
            e.preventDefault();
            await create.mutateAsync({ name, type, definition, roleArn: role }).then(
              () => {
                onOpenChange(false);
                router.push(`/t/${tid}/sfn/${encodeURIComponent(name)}`);
              },
              () => {},
            );
          }}
        >
          <div className="grid grid-cols-[1fr_10rem] gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="sm-name">Name</Label>
              <Input
                id="sm-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                aria-invalid={!!nameError}
                autoFocus
              />
              {nameError && (
                <p className="text-xs text-destructive" role="alert">
                  {nameError}
                </p>
              )}
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="sm-type">Type</Label>
              <Select id="sm-type" value={type} onChange={(e) => setType(e.target.value)}>
                <option value="STANDARD">Standard</option>
                <option value="EXPRESS">Express</option>
              </Select>
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="sm-template">Template</Label>
            <Select
              id="sm-template"
              value={template}
              onChange={(e) => {
                setTemplate(e.target.value);
                setDefinition(pretty(TEMPLATES.find((t) => t.id === e.target.value)!.definition));
              }}
            >
              {TEMPLATES.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label>Definition</Label>
            <CodeEditor value={definition} onChange={setDefinition} height="220px" label="State machine definition" />
            {errors.map((i) => (
              <p key={i.message} className="text-xs text-destructive" role="alert">
                {i.message}
              </p>
            ))}
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="sm-role">Role ARN</Label>
            <div className="flex gap-2">
              <Input
                id="sm-role"
                className="font-mono text-xs"
                placeholder="arn:aws:iam::000000000000:role/…"
                value={role}
                onChange={(e) => setRole(e.target.value)}
              />
              <Button type="button" variant="outline" onClick={() => void makeRole()} disabled={createRole.isPending}>
                {createRole.isPending && <Spinner />} Create a role
              </Button>
            </div>
            {usable.length > 0 && (
              <Select
                aria-label="Pick a role Step Functions can use"
                value=""
                onChange={(e) => setRole(e.target.value)}
              >
                <option value="">Pick a role Step Functions can use…</option>
                {usable.map((r) => (
                  <option key={r.arn} value={r.arn}>
                    {r.name}
                  </option>
                ))}
              </Select>
            )}
            <p className="text-xs text-muted-foreground">
              A Task state fails unless the role lets <code>states.amazonaws.com</code> assume it and allows what the
              task calls. Create a role makes one with both.
              {roles.data && usable.length === 0 && " No role does yet: use Create a role."}
              {hidden > 0 && ` ${hidden} other ${hidden === 1 ? "role cannot" : "roles cannot"} be used.`}
            </p>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button disabled={!name || !!nameError || !role || errors.length > 0 || create.isPending}>
              {create.isPending && <Spinner />} Create
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
