"use client";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";

import { ConfirmDialog, EmptyState, Spinner } from "@/components/common";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input, Label } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { useMutateOp, useOp } from "@/lib/aws-client";
import { timeAgo } from "@/lib/utils";

import { grantOperations, validatePrincipal } from "./logic";

type Grant = {
  GrantId: string;
  Name?: string;
  GranteePrincipal?: string;
  RetiringPrincipal?: string;
  Operations?: string[];
  CreationDate?: string;
};

// A grant lets one principal use the key for chosen operations, without editing the key policy.
export function GrantsTab({ keyId, usage }: { keyId: string; usage: string | undefined }) {
  const grants = useOp<{ Grants?: Grant[] }>("kms", "ListGrants", { KeyId: keyId }, { retry: false });
  const revoke = useMutateOp("kms", "RevokeGrant");
  const [creating, setCreating] = useState(false);
  const [revoking, setRevoking] = useState<Grant | null>(null);
  const list = grants.data?.Grants ?? [];
  const newButton = (
    <Button onClick={() => setCreating(true)}>
      <Plus /> Create grant
    </Button>
  );
  return (
    <div>
      <div className="mb-3 flex justify-end">{newButton}</div>
      {grants.isLoading ? null : grants.isError ? (
        <p className="text-sm text-destructive" role="alert">
          {grants.error.message}
        </p>
      ) : list.length === 0 ? (
        <EmptyState
          title="No grants"
          description="A grant lets a principal use this key for chosen operations."
          action={newButton}
        />
      ) : (
        <Table>
          <THead>
            <TR>
              <TH>Grantee</TH>
              <TH>Operations</TH>
              <TH>Name</TH>
              <TH>Created</TH>
              <TH />
            </TR>
          </THead>
          <TBody>
            {list.map((g) => (
              <TR key={g.GrantId}>
                <TD className="font-mono text-xs">{g.GranteePrincipal}</TD>
                <TD className="text-xs">{(g.Operations ?? []).join(", ")}</TD>
                <TD className="text-muted-foreground">{g.Name}</TD>
                <TD className="text-muted-foreground" title={g.CreationDate}>
                  {timeAgo(g.CreationDate)}
                </TD>
                <TD className="text-right">
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Revoke grant ${g.Name || g.GrantId.slice(0, 8)}`}
                    onClick={() => setRevoking(g)}
                  >
                    <Trash2 className="text-destructive" />
                  </Button>
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
      <GrantDialog keyId={keyId} usage={usage} open={creating} onOpenChange={setCreating} />
      <ConfirmDialog
        open={!!revoking}
        onOpenChange={(v) => !v && setRevoking(null)}
        title="Revoke this grant?"
        description={`${revoking?.GranteePrincipal ?? "The principal"} can no longer use the key through it.`}
        confirmLabel="Revoke"
        onConfirm={async () => {
          if (revoking) await revoke.mutateAsync({ KeyId: keyId, GrantId: revoking.GrantId }).catch(() => {});
        }}
      />
    </div>
  );
}

function GrantDialog({
  keyId,
  usage,
  open,
  onOpenChange,
}: {
  keyId: string;
  usage: string | undefined;
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const create = useMutateOp("kms", "CreateGrant");
  const allowed = grantOperations(usage);
  const [principal, setPrincipal] = useState("");
  const [name, setName] = useState("");
  const [ops, setOps] = useState<string[]>([]);
  const error = principal.trim() ? validatePrincipal(principal) : null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Create grant</DialogTitle>
          <DialogDescription>Choose who may use the key, and for what.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate(
              {
                KeyId: keyId,
                GranteePrincipal: principal.trim(),
                Operations: allowed.filter((o) => ops.includes(o)),
                ...(name.trim() ? { Name: name.trim() } : {}),
              },
              {
                onSuccess: () => {
                  onOpenChange(false);
                  setPrincipal("");
                  setName("");
                  setOps([]);
                },
              },
            );
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor="kms-grantee">Grantee principal (ARN)</Label>
            <Input
              id="kms-grantee"
              value={principal}
              onChange={(e) => setPrincipal(e.target.value)}
              placeholder="arn:aws:iam::000000000000:role/app"
              autoFocus
              aria-invalid={!!error}
            />
            {error && <p className="text-xs text-destructive">{error}</p>}
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="kms-grant-name">Name (optional)</Label>
            <Input id="kms-grant-name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <fieldset className="grid gap-1.5">
            <legend className="mb-1 text-sm font-medium">Operations</legend>
            {allowed.map((o) => (
              <label key={o} className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={ops.includes(o)}
                  onCheckedChange={(v) => setOps((cur) => (v === true ? [...cur, o] : cur.filter((x) => x !== o)))}
                />
                {o}
              </label>
            ))}
          </fieldset>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button disabled={!principal.trim() || !!error || ops.length === 0 || create.isPending}>
              {create.isPending && <Spinner />} Create grant
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
