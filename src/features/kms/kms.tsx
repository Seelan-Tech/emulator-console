"use client";
import { KeySquare, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";

import { EmptyState, PageHeader, Spinner } from "@/components/common";
import { useTarget } from "@/components/target-context";
import { Badge } from "@/components/ui/badge";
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
import { Input, Label, Select } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { useMutateOp } from "@/lib/aws-client";
import { timeAgo } from "@/lib/utils";

import { keyName, type KeyRow, useKeys } from "./keys";
import { aliasName, isPending, KEY_TYPES, kmsHref, stateLabel, stateVariant, typeLabel, validateAlias } from "./logic";

export function KmsHome() {
  const { tid } = useTarget();
  const base = `/t/${tid}`;
  const router = useRouter();
  const list = useKeys();
  const [search, setSearch] = useState("");
  const [showPending, setShowPending] = useState(false);
  const [creating, setCreating] = useState(false);
  const all = useMemo(() => list.data?.items ?? [], [list.data]);
  const pending = all.filter((k) => isPending(k.meta?.KeyState)).length;
  const q = search.trim().toLowerCase();
  const items = useMemo(
    () =>
      all
        .filter((k) => showPending || !isPending(k.meta?.KeyState))
        .filter(
          (k) =>
            !q ||
            k.id.toLowerCase().includes(q) ||
            k.aliases.some((a) => a.toLowerCase().includes(q)) ||
            (k.meta?.Description ?? "").toLowerCase().includes(q),
        )
        .sort((a, b) => keyName(a).localeCompare(keyName(b))),
    [all, q, showPending],
  );
  const shown = all.length - (showPending ? 0 : pending);
  const newButton = (
    <Button onClick={() => setCreating(true)}>
      <Plus /> Create key
    </Button>
  );

  return (
    <div className="mx-auto w-full max-w-5xl p-6">
      <PageHeader
        title="KMS"
        description="Encryption keys: make them, use them to encrypt, sign and generate MACs, and schedule their deletion."
        actions={newButton}
      />
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Input
          className="max-w-xs"
          placeholder="Search keys"
          aria-label="Search keys"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {pending > 0 && (
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            <Checkbox checked={showPending} onCheckedChange={(v) => setShowPending(v === true)} />
            Show {pending} {pending === 1 ? "key" : "keys"} pending deletion
          </label>
        )}
      </div>
      {list.isLoading ? (
        <div className="grid gap-2">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-10" />
          ))}
        </div>
      ) : list.isError ? (
        <p className="text-sm text-destructive" role="alert">
          {list.error.message}
        </p>
      ) : shown === 0 && !q ? (
        <EmptyState
          icon={<KeySquare />}
          title="No keys"
          description="A key encrypts data, signs messages or generates MACs. It never leaves KMS."
          action={newButton}
        />
      ) : (
        <Table>
          <THead>
            <TR>
              <TH>Key</TH>
              <TH>State</TH>
              <TH>Type</TH>
              <TH>Description</TH>
              <TH>Created</TH>
            </TR>
          </THead>
          <TBody>
            {items.map((k) => (
              <Row key={k.id} row={k} href={kmsHref(base, k.id)} />
            ))}
            {items.length === 0 && (
              <TR>
                <TD colSpan={5} className="text-muted-foreground">
                  No key matches “{search}”.
                </TD>
              </TR>
            )}
          </TBody>
        </Table>
      )}
      {list.data?.truncated && (
        <p className="mt-2 text-xs text-muted-foreground">Showing the first keys only; search to narrow them.</p>
      )}
      <CreateDialog
        open={creating}
        onOpenChange={setCreating}
        taken={all.flatMap((k) => k.aliases)}
        onCreated={(id) => router.push(kmsHref(base, id))}
      />
    </div>
  );
}

function Row({ row, href }: { row: KeyRow; href: string }) {
  const m = row.meta;
  return (
    <TR>
      <TD>
        <Link className="font-medium text-primary hover:underline" href={href}>
          {keyName(row)}
        </Link>
        {row.aliases.length > 1 && (
          <span className="ml-1 text-xs text-muted-foreground">+{row.aliases.length - 1}</span>
        )}
        {m?.KeyManager === "AWS" && (
          <Badge variant="outline" className="ml-2">
            AWS managed
          </Badge>
        )}
        {row.aliases.length > 0 && <div className="font-mono text-xs text-muted-foreground">{row.id}</div>}
      </TD>
      <TD>
        <Badge variant={stateVariant(m?.KeyState)}>{stateLabel(m?.KeyState)}</Badge>
      </TD>
      <TD className="text-muted-foreground">{typeLabel(m?.KeySpec, m?.KeyUsage)}</TD>
      <TD className="text-muted-foreground">{m?.Description}</TD>
      <TD className="text-muted-foreground" title={m?.CreationDate}>
        {timeAgo(m?.CreationDate)}
      </TD>
    </TR>
  );
}

function CreateDialog({
  open,
  onOpenChange,
  taken,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  taken: string[];
  onCreated: (id: string) => void;
}) {
  const { tid } = useTarget();
  const createKey = useMutateOp<{ KeyMetadata?: { KeyId?: string } }>("kms", "CreateKey");
  const createAlias = useMutateOp("kms", "CreateAlias");
  const [description, setDescription] = useState("");
  const [type, setType] = useState(KEY_TYPES[0]!.value);
  const [alias, setAlias] = useState("");
  const aliasError = alias.trim() ? validateAlias(alias, taken) : null;
  const pending = createKey.isPending || createAlias.isPending;
  const groups = [...new Set(KEY_TYPES.map((t) => t.group))];

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const chosen = KEY_TYPES.find((t) => t.value === type)!;
    let id: string | undefined;
    try {
      const out = await createKey.mutateAsync({
        KeySpec: chosen.spec,
        KeyUsage: chosen.usage,
        ...(description.trim() ? { Description: description.trim() } : {}),
      });
      id = out.KeyMetadata?.KeyId;
    } catch {
      return; // the hook already toasted the failure
    }
    if (!id) return;
    if (alias.trim()) {
      try {
        await createAlias.mutateAsync({ AliasName: aliasName(alias), TargetKeyId: id });
      } catch {
        // the key exists: go to it, the failure was toasted
      }
    }
    onOpenChange(false);
    setDescription("");
    setAlias("");
    setType(KEY_TYPES[0]!.value);
    onCreated(id);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange} key={tid}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Create key</DialogTitle>
          <DialogDescription>
            A key cannot be changed to another type later, and it cannot be deleted at once: deleting is scheduled.
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-3" onSubmit={submit}>
          <div className="grid gap-1.5">
            <Label htmlFor="kms-type">Key type</Label>
            <Select id="kms-type" value={type} onChange={(e) => setType(e.target.value)}>
              {groups.map((g) => (
                <optgroup key={g} label={g}>
                  {KEY_TYPES.filter((t) => t.group === g).map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="kms-alias">Alias (optional)</Label>
            <div className="flex items-center gap-1">
              <span className="font-mono text-sm text-muted-foreground">alias/</span>
              <Input
                id="kms-alias"
                value={alias.replace(/^alias\//, "")}
                onChange={(e) => setAlias(e.target.value)}
                aria-invalid={!!aliasError}
                autoFocus
              />
            </div>
            {aliasError && <p className="text-xs text-destructive">{aliasError}</p>}
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="kms-desc">Description (optional)</Label>
            <Input id="kms-desc" value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button disabled={!!aliasError || pending}>{pending && <Spinner />} Create</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
