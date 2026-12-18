"use client";
import { Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { ConfirmDialog, CopyButton, EmptyState, PageHeader, Spinner } from "@/components/common";
import { useTarget } from "@/components/target-context";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { OpError, useMutateOp, useOp } from "@/lib/aws-client";

import { AliasesTab } from "./aliases";
import { GrantsTab } from "./grants";
import type { KeyMeta } from "./keys";
import { aliasShort, dateOf, isPending, listHref, MAX_WINDOW, MIN_WINDOW, validateWindow } from "./logic";
import { OverviewTab } from "./overview";
import { PolicyTab } from "./policy";
import { TagsTab } from "./tags";
import { TryTab } from "./try-it";

const isMissing = (e: unknown) => e instanceof OpError && e.awsName === "NotFoundException";

export function KeyView({ id }: { id: string }) {
  const { tid } = useTarget();
  const get = useOp<{ KeyMetadata?: KeyMeta }>("kms", "DescribeKey", { KeyId: id }, { retry: false });
  const aliases = useOp<{ Aliases?: { AliasName: string }[] }>("kms", "ListAliases", { KeyId: id }, { retry: false });
  const m = get.data?.KeyMetadata;
  const names = (aliases.data?.Aliases ?? []).map((a) => a.AliasName).sort();
  const title = names[0] ? aliasShort(names[0]) : id;
  const back = (
    <Link
      href={listHref(`/t/${tid}`)}
      className="mb-1 inline-block text-sm text-muted-foreground hover:text-foreground"
    >
      ← KMS
    </Link>
  );

  return (
    <div className="mx-auto w-full max-w-5xl p-6">
      <PageHeader title={title} description={m?.Description || undefined}>
        {back}
      </PageHeader>
      {get.isLoading ? (
        <Skeleton className="h-40" />
      ) : isMissing(get.error) ? (
        <EmptyState
          title="This key does not exist"
          description="Check the key ID or alias."
          action={
            <Button asChild variant="outline">
              <Link href={listHref(`/t/${tid}`)}>Back to keys</Link>
            </Button>
          }
        />
      ) : get.isError || !m ? (
        <p className="text-sm text-destructive" role="alert">
          {get.error?.message ?? "The emulator returned no key"}
        </p>
      ) : (
        <Detail meta={m} aliasNames={names} />
      )}
    </div>
  );
}

function Detail({ meta, aliasNames }: { meta: KeyMeta; aliasNames: string[] }) {
  const managed = meta.KeyManager === "AWS";
  const pending = isPending(meta.KeyState);
  // The tabs depend on the key's state: once its deletion is scheduled only Overview is left, so a tab that is gone
  // (the one the deletion was scheduled from) gives way to Overview instead of leaving the page empty.
  const [tab, setTab] = useState("overview");
  const available = pending
    ? ["overview"]
    : managed
      ? ["overview", "aliases", "policy"]
      : ["overview", "aliases", "policy", "tags", "grants", "try", "danger"];
  if (!available.includes(tab)) setTab("overview");
  return (
    <>
      <div className="mb-4 grid gap-1 text-xs text-muted-foreground">
        <span className="flex items-center gap-1 font-mono">
          {meta.Arn}
          {meta.Arn && <CopyButton value={meta.Arn} label="Copy ARN" />}
        </span>
      </div>
      {pending && <PendingBanner meta={meta} />}
      <Tabs value={available.includes(tab) ? tab : "overview"} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="overview">Overview</TabsTrigger>
          {!pending && <TabsTrigger value="aliases">Aliases</TabsTrigger>}
          {!pending && <TabsTrigger value="policy">Key policy</TabsTrigger>}
          {!pending && !managed && <TabsTrigger value="tags">Tags</TabsTrigger>}
          {!pending && !managed && <TabsTrigger value="grants">Grants</TabsTrigger>}
          {!pending && !managed && <TabsTrigger value="try">Try it</TabsTrigger>}
          {!pending && !managed && <TabsTrigger value="danger">Delete</TabsTrigger>}
        </TabsList>
        <TabsContent value="overview">
          <OverviewTab meta={meta} readOnly={managed || pending} />
        </TabsContent>
        {!pending && (
          <>
            <TabsContent value="aliases">
              <AliasesTab keyId={meta.KeyId} readOnly={managed} />
            </TabsContent>
            <TabsContent value="policy">
              <PolicyTab keyId={meta.KeyId} readOnly={managed} />
            </TabsContent>
          </>
        )}
        {!pending && !managed && (
          <>
            <TabsContent value="tags">
              <TagsTab keyId={meta.KeyId} />
            </TabsContent>
            <TabsContent value="grants">
              <GrantsTab keyId={meta.KeyId} usage={meta.KeyUsage} />
            </TabsContent>
            <TabsContent value="try">
              <TryTab meta={meta} />
            </TabsContent>
            <TabsContent value="danger">
              <DeleteTab meta={meta} name={aliasNames[0] ? aliasShort(aliasNames[0]) : meta.KeyId} />
            </TabsContent>
          </>
        )}
      </Tabs>
    </>
  );
}

// A key that is scheduled for deletion: when, and the way back.
function PendingBanner({ meta }: { meta: KeyMeta }) {
  const cancel = useMutateOp("kms", "CancelKeyDeletion");
  return (
    <div
      role="status"
      className="mb-4 flex flex-wrap items-center gap-3 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm"
    >
      <span>
        This key is scheduled for deletion{meta.DeletionDate ? ` on ${dateOf(meta.DeletionDate)}` : ""}. It cannot be
        used until the deletion is cancelled, and it is then disabled.
      </span>
      <Button
        variant="outline"
        className="ml-auto"
        disabled={cancel.isPending}
        onClick={() => cancel.mutate({ KeyId: meta.KeyId })}
      >
        {cancel.isPending && <Spinner />} Cancel deletion
      </Button>
    </div>
  );
}

function DeleteTab({ meta, name }: { meta: KeyMeta; name: string }) {
  const schedule = useMutateOp("kms", "ScheduleKeyDeletion");
  const [days, setDays] = useState(String(MIN_WINDOW));
  const [confirm, setConfirm] = useState(false);
  const error = validateWindow(days);
  return (
    <>
      <Card>
        <CardContent className="grid gap-3 pt-4">
          <p className="text-sm text-muted-foreground">
            A key is not deleted at once: it waits for a period, during which it cannot be used and the deletion can be
            cancelled. Anything encrypted with it cannot be decrypted after that. The emulator keeps listing the key as
            pending deletion.
          </p>
          <div className="grid gap-1.5 sm:max-w-xs">
            <Label htmlFor="kms-window">Waiting period (days)</Label>
            <Input
              id="kms-window"
              inputMode="numeric"
              value={days}
              onChange={(e) => setDays(e.target.value)}
              aria-invalid={!!error}
            />
            <p className={error ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
              {error ?? `From ${MIN_WINDOW} to ${MAX_WINDOW} days.`}
            </p>
          </div>
          <Button
            variant="outline"
            className="justify-self-start text-destructive-text"
            disabled={!!error}
            onClick={() => setConfirm(true)}
          >
            <Trash2 /> Schedule key deletion
          </Button>
        </CardContent>
      </Card>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`Schedule deletion of “${name}”?`}
        description={`The key stops working now and is deleted after ${days} days unless you cancel.`}
        typeToConfirm={name}
        confirmLabel="Schedule deletion"
        onConfirm={async () => {
          await schedule.mutateAsync({ KeyId: meta.KeyId, PendingWindowInDays: Number(days) }).catch(() => {});
        }}
      />
    </>
  );
}
