"use client";
import { Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { CodeEditor } from "@/components/code-editor";
import { ConfirmDialog, CopyButton, EmptyState, PageHeader, Spinner } from "@/components/common";
import { useTarget } from "@/components/target-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useMutateOp, useOp, useRunOp } from "@/lib/aws-client";
import { hardNavigate } from "@/lib/navigation";
import { timeAgo } from "@/lib/utils";

import { deletePolicy } from "./cascade";
import { iamHref, isAwsManaged, listHref, policyNameOf, prettyDocument, statements, validateDocument } from "./logic";
import { isMissing } from "./principal-view";

type Policy = {
  PolicyName?: string;
  Arn?: string;
  DefaultVersionId?: string;
  AttachmentCount?: number;
  Description?: string;
  CreateDate?: string;
  UpdateDate?: string;
};
type Version = { VersionId: string; IsDefaultVersion?: boolean; CreateDate?: string };

export function PolicyView({ arn }: { arn: string }) {
  const { tid } = useTarget();
  const get = useOp<{ Policy?: Policy }>("iam", "GetPolicy", { PolicyArn: arn }, { retry: false });
  const p = get.data?.Policy;
  const managed = isAwsManaged(arn);

  return (
    <div className="mx-auto w-full max-w-5xl p-6">
      <PageHeader
        title={p?.PolicyName ?? policyNameOf(arn)}
        description={p?.Description || undefined}
        actions={managed && <Badge variant="outline">AWS managed</Badge>}
      >
        <Link
          href={listHref(`/t/${tid}`, "policies")}
          className="mb-1 inline-block text-sm text-muted-foreground hover:text-foreground"
        >
          ← IAM / policies
        </Link>
      </PageHeader>
      {get.isLoading ? (
        <Skeleton className="h-40" />
      ) : isMissing(get.error) ? (
        <EmptyState
          title="This policy does not exist"
          description="It may have been deleted."
          action={
            <Button asChild variant="outline">
              <Link href={listHref(`/t/${tid}`, "policies")}>Back to policies</Link>
            </Button>
          }
        />
      ) : get.isError ? (
        <p className="text-sm text-destructive" role="alert">
          {get.error.message}
        </p>
      ) : (
        <>
          <div className="mb-4 grid gap-1 text-xs text-muted-foreground">
            <span className="flex items-center gap-1 font-mono">
              {arn}
              <CopyButton value={arn} label="Copy ARN" />
            </span>
            <span>
              Version {p?.DefaultVersionId} · attached to {p?.AttachmentCount ?? 0} · updated {timeAgo(p?.UpdateDate)}
            </span>
          </div>
          <Tabs defaultValue="document">
            <TabsList>
              <TabsTrigger value="document">Document</TabsTrigger>
              <TabsTrigger value="versions">Versions</TabsTrigger>
              <TabsTrigger value="attached">Attached to</TabsTrigger>
              {!managed && <TabsTrigger value="danger">Delete</TabsTrigger>}
            </TabsList>
            <TabsContent value="document">
              <DocumentTab arn={arn} versionId={p?.DefaultVersionId} />
            </TabsContent>
            <TabsContent value="versions">
              <VersionsTab arn={arn} managed={managed} />
            </TabsContent>
            <TabsContent value="attached">
              <AttachedTab arn={arn} />
            </TabsContent>
            {!managed && (
              <TabsContent value="danger">
                <DeleteTab arn={arn} name={p?.PolicyName ?? policyNameOf(arn)} attached={p?.AttachmentCount ?? 0} />
              </TabsContent>
            )}
          </Tabs>
        </>
      )}
    </div>
  );
}

function useVersionDocument(arn: string, versionId: string | undefined) {
  return useOp<{ PolicyVersion?: { Document?: string } }>(
    "iam",
    "GetPolicyVersion",
    { PolicyArn: arn, VersionId: versionId },
    { enabled: !!versionId },
  );
}

function DocumentTab({ arn, versionId }: { arn: string; versionId: string | undefined }) {
  const doc = useVersionDocument(arn, versionId);
  const raw = doc.data?.PolicyVersion?.Document;
  const rows = statements(raw);
  if (doc.isLoading) return <Skeleton className="h-40" />;
  if (doc.isError)
    return (
      <p className="text-sm text-destructive" role="alert">
        {doc.error.message}
      </p>
    );
  return (
    <div className="grid gap-4">
      <Table>
        <THead>
          <TR>
            <TH>Effect</TH>
            <TH>Actions</TH>
            <TH>Resources</TH>
          </TR>
        </THead>
        <TBody>
          {rows.map((r, i) => (
            <TR key={i}>
              <TD>
                <Badge variant={r.effect === "Allow" ? "success" : "destructive"}>{r.effect}</Badge>
              </TD>
              <TD className="font-mono text-xs">{r.actions.join(", ")}</TD>
              <TD className="font-mono text-xs">{r.resources.join(", ") || "—"}</TD>
            </TR>
          ))}
          {rows.length === 0 && (
            <TR>
              <TD colSpan={3} className="text-muted-foreground">
                No statements.
              </TD>
            </TR>
          )}
        </TBody>
      </Table>
      <div className="grid gap-1.5">
        <Label>Document (version {versionId})</Label>
        <CodeEditor value={prettyDocument(raw)} readOnly height="260px" label="Policy document" />
      </div>
    </div>
  );
}

function VersionsTab({ arn, managed }: { arn: string; managed: boolean }) {
  const versions = useOp<{ Versions?: Version[] }>("iam", "ListPolicyVersions", { PolicyArn: arn });
  const setDefault = useMutateOp("iam", "SetDefaultPolicyVersion");
  const remove = useMutateOp("iam", "DeletePolicyVersion");
  const [viewing, setViewing] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const list = versions.data?.Versions ?? [];
  return (
    <div>
      {!managed && (
        <div className="mb-3 flex items-center gap-3">
          <Button onClick={() => setCreating(true)} disabled={list.length >= 5}>
            New version
          </Button>
          {list.length >= 5 && (
            <span className="text-xs text-muted-foreground">A policy keeps five versions: delete one first.</span>
          )}
        </div>
      )}
      {versions.isError ? (
        <p className="text-sm text-destructive" role="alert">
          {versions.error.message}
        </p>
      ) : (
        <Table>
          <THead>
            <TR>
              <TH>Version</TH>
              <TH>Created</TH>
              <TH />
            </TR>
          </THead>
          <TBody>
            {list.map((v) => (
              <TR key={v.VersionId}>
                <TD className="font-medium">
                  {v.VersionId}
                  {v.IsDefaultVersion && (
                    <Badge variant="success" className="ml-2">
                      Default
                    </Badge>
                  )}
                </TD>
                <TD className="text-muted-foreground" title={v.CreateDate}>
                  {timeAgo(v.CreateDate)}
                </TD>
                <TD className="text-right">
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`View ${v.VersionId}`}
                    onClick={() => setViewing(v.VersionId)}
                  >
                    View
                  </Button>
                  {!managed && !v.IsDefaultVersion && (
                    <>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Make ${v.VersionId} the default`}
                        disabled={setDefault.isPending}
                        onClick={() => setDefault.mutate({ PolicyArn: arn, VersionId: v.VersionId })}
                      >
                        Make default
                      </Button>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={`Delete ${v.VersionId}`}
                        onClick={() => remove.mutate({ PolicyArn: arn, VersionId: v.VersionId })}
                      >
                        <Trash2 className="text-destructive" />
                      </Button>
                    </>
                  )}
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
      {viewing && <ViewDialog arn={arn} versionId={viewing} onClose={() => setViewing(null)} />}
      {creating && <NewVersionDialog arn={arn} onClose={() => setCreating(false)} />}
    </div>
  );
}

function ViewDialog({ arn, versionId, onClose }: { arn: string; versionId: string; onClose: () => void }) {
  const doc = useVersionDocument(arn, versionId);
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Version {versionId}</DialogTitle>
          <DialogDescription>The document as it was saved.</DialogDescription>
        </DialogHeader>
        {doc.isLoading ? (
          <Spinner />
        ) : (
          <CodeEditor
            value={prettyDocument(doc.data?.PolicyVersion?.Document)}
            readOnly
            height="280px"
            label={`Version ${versionId}`}
          />
        )}
        <DialogFooter>
          <Button onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function NewVersionDialog({ arn, onClose }: { arn: string; onClose: () => void }) {
  const policy = useOp<{ Policy?: Policy }>("iam", "GetPolicy", { PolicyArn: arn });
  const current = useVersionDocument(arn, policy.data?.Policy?.DefaultVersionId);
  const create = useMutateOp("iam", "CreatePolicyVersion");
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? prettyDocument(current.data?.PolicyVersion?.Document);
  const error = validateDocument(text);
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New version</DialogTitle>
          <DialogDescription>
            It becomes the default version, and everything the policy is attached to uses it.
          </DialogDescription>
        </DialogHeader>
        {current.isLoading ? (
          <Spinner />
        ) : (
          <div className="grid gap-1.5">
            <CodeEditor value={text} onChange={setDraft} height="280px" label="Policy document" />
            {error && <p className="text-xs text-destructive">{error}</p>}
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!!error || current.isLoading || create.isPending}
            onClick={() =>
              create.mutate({ PolicyArn: arn, PolicyDocument: text, SetAsDefault: true }, { onSuccess: onClose })
            }
          >
            {create.isPending && <Spinner />} Save as new version
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AttachedTab({ arn }: { arn: string }) {
  const { tid } = useTarget();
  const base = `/t/${tid}`;
  const e = useOp<{
    PolicyRoles?: { RoleName: string }[];
    PolicyUsers?: { UserName: string }[];
    PolicyGroups?: { GroupName: string }[];
  }>("iam", "ListEntitiesForPolicy", { PolicyArn: arn });
  const rows = [
    ...(e.data?.PolicyRoles ?? []).map((r) => ({ kind: "role" as const, name: r.RoleName })),
    ...(e.data?.PolicyUsers ?? []).map((u) => ({ kind: "user" as const, name: u.UserName })),
    ...(e.data?.PolicyGroups ?? []).map((g) => ({ kind: "group" as const, name: g.GroupName })),
  ];
  if (e.isError)
    return (
      <p className="text-sm text-destructive" role="alert">
        {e.error.message}
      </p>
    );
  if (!e.isLoading && rows.length === 0)
    return <p className="text-sm text-muted-foreground">Not attached to any role, user or group.</p>;
  return (
    <Table>
      <THead>
        <TR>
          <TH>Name</TH>
          <TH>Kind</TH>
        </TR>
      </THead>
      <TBody>
        {rows.map((r) => (
          <TR key={`${r.kind}:${r.name}`}>
            <TD>
              <Link className="font-medium text-primary hover:underline" href={iamHref(base, r.kind, r.name)}>
                {r.name}
              </Link>
            </TD>
            <TD className="text-muted-foreground">{r.kind}</TD>
          </TR>
        ))}
      </TBody>
    </Table>
  );
}

function DeleteTab({ arn, name, attached }: { arn: string; name: string; attached: number }) {
  const { tid } = useTarget();
  const run = useRunOp();
  const [confirm, setConfirm] = useState(false);
  return (
    <>
      <Card>
        <CardContent className="grid gap-3 pt-4">
          <p className="text-sm text-muted-foreground">
            {attached > 0
              ? `This policy is attached to ${attached} role${attached === 1 ? "" : "s"}, users or groups. Detach it from each (see “Attached to”) before deleting it.`
              : "All its versions are deleted."}
          </p>
          <Button
            variant="outline"
            className="justify-self-start text-destructive-text"
            disabled={attached > 0}
            onClick={() => setConfirm(true)}
          >
            <Trash2 /> Delete policy
          </Button>
        </CardContent>
      </Card>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`Delete “${name}”?`}
        description="All its versions are deleted. This cannot be undone."
        typeToConfirm={name}
        onConfirm={async () => {
          try {
            await deletePolicy((op, input) => run("iam", op, input, { invalidate: false }), arn);
          } catch (e) {
            toast.error(`Could not delete policy “${name}”: ${(e as Error).message}`);
            return;
          }
          hardNavigate(listHref(`/t/${tid}`, "policies"));
        }}
      />
    </>
  );
}
