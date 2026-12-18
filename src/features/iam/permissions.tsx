"use client";
import { Pencil, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { CodeEditor } from "@/components/code-editor";
import { ConfirmDialog, Spinner } from "@/components/common";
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
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { useMutateOp, useOp } from "@/lib/aws-client";

import { type PolicyScope, useEntities } from "./entities";
import {
  EXAMPLE_POLICY,
  iamHref,
  isAwsManaged,
  prettyDocument,
  type Principal,
  PRINCIPALS,
  validateDocument,
  validateName,
} from "./logic";

type Attached = { AttachedPolicies?: { PolicyName: string; PolicyArn: string }[] };

// Managed policies attached to a role, user or group, and the inline policies written on it.
export function PermissionsTab({ kind, name }: { kind: Principal; name: string }) {
  const { tid } = useTarget();
  const ops = PRINCIPALS[kind];
  const who = { [ops.name]: name };
  const attached = useOp<Attached>("iam", ops.attached, who);
  const inline = useOp<{ PolicyNames?: string[] }>("iam", ops.inline, who);
  const detach = useMutateOp("iam", ops.detach);
  const [attaching, setAttaching] = useState(false);
  const [editing, setEditing] = useState<string | null | undefined>(undefined); // undefined: closed, null: new
  const [removing, setRemoving] = useState<string | null>(null);
  const del = useMutateOp("iam", ops.deleteInline);
  const list = attached.data?.AttachedPolicies ?? [];
  const names = inline.data?.PolicyNames ?? [];

  return (
    <div className="grid gap-6">
      <section aria-labelledby="iam-managed">
        <div className="mb-2 flex items-center justify-between">
          <h2 id="iam-managed" className="text-sm font-medium">
            Attached policies
          </h2>
          <Button size="sm" onClick={() => setAttaching(true)}>
            <Plus /> Attach policy
          </Button>
        </div>
        {attached.isError ? (
          <p className="text-sm text-destructive" role="alert">
            {attached.error.message}
          </p>
        ) : list.length === 0 ? (
          <p className="text-sm text-muted-foreground">No policies attached.</p>
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Policy</TH>
                <TH />
              </TR>
            </THead>
            <TBody>
              {list.map((p) => (
                <TR key={p.PolicyArn}>
                  <TD>
                    <Link
                      className="font-medium text-primary hover:underline"
                      href={iamHref(`/t/${tid}`, "policy", p.PolicyArn)}
                    >
                      {p.PolicyName}
                    </Link>
                    {isAwsManaged(p.PolicyArn) && (
                      <Badge variant="outline" className="ml-2">
                        AWS managed
                      </Badge>
                    )}
                  </TD>
                  <TD className="text-right">
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Detach ${p.PolicyName}`}
                      disabled={detach.isPending}
                      onClick={() => detach.mutate({ ...who, PolicyArn: p.PolicyArn })}
                    >
                      Detach
                    </Button>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </section>

      <section aria-labelledby="iam-inline">
        <div className="mb-2 flex items-center justify-between">
          <h2 id="iam-inline" className="text-sm font-medium">
            Inline policies
          </h2>
          <Button size="sm" variant="outline" onClick={() => setEditing(null)}>
            <Plus /> Add inline policy
          </Button>
        </div>
        {inline.isError ? (
          <p className="text-sm text-destructive" role="alert">
            {inline.error.message}
          </p>
        ) : names.length === 0 ? (
          <p className="text-sm text-muted-foreground">No inline policies.</p>
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Name</TH>
                <TH />
              </TR>
            </THead>
            <TBody>
              {names.map((n) => (
                <TR key={n}>
                  <TD className="font-medium">{n}</TD>
                  <TD className="text-right">
                    <Button size="icon-sm" variant="ghost" aria-label={`Edit ${n}`} onClick={() => setEditing(n)}>
                      <Pencil />
                    </Button>
                    <Button size="icon-sm" variant="ghost" aria-label={`Delete ${n}`} onClick={() => setRemoving(n)}>
                      <Trash2 className="text-destructive" />
                    </Button>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </section>

      <AttachDialog
        kind={kind}
        name={name}
        open={attaching}
        onOpenChange={setAttaching}
        attached={list.map((p) => p.PolicyArn)}
      />
      {editing !== undefined && (
        <InlineDialog
          kind={kind}
          name={name}
          policyName={editing}
          onClose={() => setEditing(undefined)}
          existing={names}
        />
      )}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(v) => !v && setRemoving(null)}
        title={`Delete the inline policy “${removing}”?`}
        description={`The permissions it gives the ${kind} are removed.`}
        confirmLabel="Delete"
        onConfirm={async () => {
          await del.mutateAsync({ ...who, PolicyName: removing! });
          setRemoving(null);
        }}
      />
    </div>
  );
}

function AttachDialog({
  kind,
  name,
  open,
  onOpenChange,
  attached,
}: {
  kind: Principal;
  name: string;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  attached: string[];
}) {
  const ops = PRINCIPALS[kind];
  const attach = useMutateOp("iam", ops.attach);
  const [scope, setScope] = useState<PolicyScope>("Local");
  const [arn, setArn] = useState("");
  const policies = useEntities("policy", scope, open);
  const choices = (policies.data?.items ?? []).filter((p) => !attached.includes(p.arn));
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Attach a policy</DialogTitle>
          <DialogDescription>Give the {kind} the permissions of a managed policy.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            attach.mutate(
              { [ops.name]: name, PolicyArn: arn },
              {
                onSuccess: () => {
                  setArn("");
                  onOpenChange(false);
                },
              },
            );
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor="iam-attach-scope">Policies</Label>
            <Select
              id="iam-attach-scope"
              value={scope}
              onChange={(e) => {
                setScope(e.target.value as PolicyScope);
                setArn("");
              }}
            >
              <option value="Local">Your policies</option>
              <option value="AWS">AWS managed</option>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="iam-attach-policy">Policy</Label>
            <Select id="iam-attach-policy" value={arn} onChange={(e) => setArn(e.target.value)}>
              <option value="">{policies.isLoading ? "Loading…" : "Choose a policy"}</option>
              {choices.map((p) => (
                <option key={p.arn} value={p.arn}>
                  {p.name}
                </option>
              ))}
            </Select>
            {!policies.isLoading && choices.length === 0 && (
              <p className="text-xs text-muted-foreground">
                {scope === "Local"
                  ? "No policy of yours is free to attach: create one on the Policies tab."
                  : "Nothing left to attach."}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button disabled={!arn || attach.isPending}>{attach.isPending && <Spinner />} Attach</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// null: a new inline policy; a name: edit that one (its document is read when the dialog opens).
function InlineDialog({
  kind,
  name,
  policyName,
  existing,
  onClose,
}: {
  kind: Principal;
  name: string;
  policyName: string | null;
  existing: string[];
  onClose: () => void;
}) {
  const ops = PRINCIPALS[kind];
  const put = useMutateOp("iam", ops.putInline);
  const current = useOp<{ PolicyDocument?: string }>(
    "iam",
    ops.getInline,
    { [ops.name]: name, PolicyName: policyName },
    { enabled: policyName !== null },
  );
  const [title, setTitle] = useState("");
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? (policyName === null ? EXAMPLE_POLICY : prettyDocument(current.data?.PolicyDocument));
  const target = policyName ?? title;
  const nameError =
    policyName === null && title
      ? (validateName("policy", title) ??
        (existing.includes(title) ? "A policy with this name exists: edit it instead" : null))
      : null;
  const docError = validateDocument(text);
  const loading = policyName !== null && current.isLoading;

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{policyName === null ? "Add an inline policy" : `Edit ${policyName}`}</DialogTitle>
          <DialogDescription>An inline policy lives and dies with this {kind}.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            put.mutate({ [ops.name]: name, PolicyName: target, PolicyDocument: text }, { onSuccess: onClose });
          }}
        >
          {policyName === null && (
            <div className="grid gap-1.5">
              <Label htmlFor="iam-inline-name">Name</Label>
              <Input
                id="iam-inline-name"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                autoFocus
                aria-invalid={!!nameError}
              />
              {nameError && <p className="text-xs text-destructive">{nameError}</p>}
            </div>
          )}
          <div className="grid gap-1.5">
            <Label>Policy document</Label>
            {loading ? (
              <Spinner />
            ) : (
              <CodeEditor value={text} onChange={setDraft} height="240px" label="Policy document" />
            )}
            {docError && !loading && <p className="text-xs text-destructive">{docError}</p>}
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button disabled={!target || !!nameError || !!docError || loading || put.isPending}>
              {put.isPending && <Spinner />} Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
