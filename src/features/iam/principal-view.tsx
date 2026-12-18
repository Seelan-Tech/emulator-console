"use client";
import { Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { CodeEditor } from "@/components/code-editor";
import { ConfirmDialog, CopyButton, EmptyState, PageHeader, Spinner } from "@/components/common";
import { useTarget } from "@/components/target-context";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { OpError, useMutateOp, useOp, useRunOp } from "@/lib/aws-client";
import { hardNavigate } from "@/lib/navigation";
import { timeAgo } from "@/lib/utils";

import { AccessKeysTab } from "./access-keys";
import { emptyAndDelete } from "./cascade";
import { listHref, prettyDocument, type Principal, PRINCIPALS, statements, validateDocument } from "./logic";
import { MembershipTab } from "./members";
import { PermissionsTab } from "./permissions";
import { SimulateTab } from "./simulate";

type Entity = {
  Arn?: string;
  RoleName?: string;
  UserName?: string;
  GroupName?: string;
  Description?: string;
  MaxSessionDuration?: number;
  CreateDate?: string;
  AssumeRolePolicyDocument?: string;
  RoleLastUsed?: { LastUsedDate?: string; Region?: string };
};

export const isMissing = (e: unknown) => e instanceof OpError && !!e.awsName?.startsWith("NoSuchEntity");

export function PrincipalView({ kind, name }: { kind: Principal; name: string }) {
  const { tid } = useTarget();
  const ops = PRINCIPALS[kind];
  const get = useOp<{ Role?: Entity; User?: Entity; Group?: Entity }>(
    "iam",
    kind === "role" ? "GetRole" : kind === "user" ? "GetUser" : "GetGroup",
    { [ops.name]: name },
    { retry: false },
  );
  const e = kind === "role" ? get.data?.Role : kind === "user" ? get.data?.User : get.data?.Group;

  return (
    <div className="mx-auto w-full max-w-5xl p-6">
      <PageHeader title={name} description={e?.Description || undefined}>
        <Link
          href={listHref(`/t/${tid}`, ops.tab)}
          className="mb-1 inline-block text-sm text-muted-foreground hover:text-foreground"
        >
          ← IAM / {ops.tab}
        </Link>
      </PageHeader>
      {get.isLoading ? (
        <Skeleton className="h-40" />
      ) : isMissing(get.error) ? (
        <EmptyState
          title={`This ${kind} does not exist`}
          description="It may have been deleted."
          action={
            <Button asChild variant="outline">
              <Link href={listHref(`/t/${tid}`, ops.tab)}>Back to {ops.tab}</Link>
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
              {e?.Arn}
              {e?.Arn && <CopyButton value={e.Arn} label="Copy ARN" />}
            </span>
            <span>Created {timeAgo(e?.CreateDate)}</span>
          </div>
          <Tabs defaultValue="permissions">
            <TabsList>
              <TabsTrigger value="permissions">Permissions</TabsTrigger>
              {kind === "role" && <TabsTrigger value="trust">Trust policy</TabsTrigger>}
              {kind === "user" && <TabsTrigger value="groups">Groups</TabsTrigger>}
              {kind === "group" && <TabsTrigger value="members">Members</TabsTrigger>}
              {kind === "user" && <TabsTrigger value="keys">Access keys</TabsTrigger>}
              {kind !== "group" && <TabsTrigger value="details">Details</TabsTrigger>}
              {kind !== "group" && <TabsTrigger value="test">Test access</TabsTrigger>}
              <TabsTrigger value="danger">Delete</TabsTrigger>
            </TabsList>
            <TabsContent value="permissions">
              <PermissionsTab kind={kind} name={name} />
            </TabsContent>
            {kind === "role" && (
              <TabsContent value="trust">
                <TrustTab name={name} document={e?.AssumeRolePolicyDocument} />
              </TabsContent>
            )}
            {kind === "user" && (
              <TabsContent value="groups">
                <MembershipTab kind="user" name={name} />
              </TabsContent>
            )}
            {kind === "group" && (
              <TabsContent value="members">
                <MembershipTab kind="group" name={name} />
              </TabsContent>
            )}
            {kind === "user" && (
              <TabsContent value="keys">
                <AccessKeysTab user={name} />
              </TabsContent>
            )}
            {kind !== "group" && (
              <TabsContent value="details">
                <DetailsTab kind={kind} name={name} e={e} />
              </TabsContent>
            )}
            {kind !== "group" && e?.Arn && (
              <TabsContent value="test">
                <SimulateTab arn={e.Arn} />
              </TabsContent>
            )}
            <TabsContent value="danger">
              <DeleteTab kind={kind} name={name} />
            </TabsContent>
          </Tabs>
        </>
      )}
    </div>
  );
}

function TrustTab({ name, document }: { name: string; document: string | undefined }) {
  const update = useMutateOp("iam", "UpdateAssumeRolePolicy");
  const current = prettyDocument(document);
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? current;
  const error = validateDocument(text, true);
  const rows = statements(document);
  return (
    <div className="grid gap-4">
      <div>
        <h2 className="mb-2 text-sm font-medium">Who can assume this role</h2>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No statements.</p>
        ) : (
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
      </div>
      <div className="grid gap-1.5">
        <Label>Trust policy document</Label>
        <CodeEditor value={text} onChange={setDraft} height="260px" label="Trust policy document" />
        {error && draft !== null && <p className="text-xs text-destructive">{error}</p>}
        <div className="flex gap-2">
          <Button
            disabled={draft === null || draft === current || !!error || update.isPending}
            onClick={() => update.mutate({ RoleName: name, PolicyDocument: text }, { onSuccess: () => setDraft(null) })}
          >
            {update.isPending && <Spinner />} Save trust policy
          </Button>
          {draft !== null && (
            <Button variant="ghost" onClick={() => setDraft(null)}>
              Discard changes
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

function DetailsTab({ kind, name, e }: { kind: "role" | "user"; name: string; e: Entity | undefined }) {
  return (
    <div className="grid gap-6">
      {kind === "role" && <RoleSettings name={name} e={e} />}
      <TagsPanel kind={kind} name={name} />
    </div>
  );
}

function RoleSettings({ name, e }: { name: string; e: Entity | undefined }) {
  const update = useMutateOp("iam", "UpdateRole");
  const [description, setDescription] = useState<string | null>(null);
  const [duration, setDuration] = useState<string | null>(null);
  const d = description ?? e?.Description ?? "";
  const s = duration ?? String(e?.MaxSessionDuration ?? 3600);
  const seconds = Number(s);
  const bad = !Number.isInteger(seconds) || seconds < 3600 || seconds > 43200;
  const changed = d !== (e?.Description ?? "") || seconds !== (e?.MaxSessionDuration ?? 3600);
  return (
    <form
      className="grid gap-3 sm:max-w-xl"
      onSubmit={(ev) => {
        ev.preventDefault();
        update.mutate(
          { RoleName: name, Description: d, MaxSessionDuration: seconds },
          {
            onSuccess: () => {
              setDescription(null);
              setDuration(null);
            },
          },
        );
      }}
    >
      <div className="grid gap-1.5">
        <Label htmlFor="iam-role-desc">Description</Label>
        <Input id="iam-role-desc" value={d} onChange={(ev) => setDescription(ev.target.value)} />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="iam-role-duration">Maximum session (seconds)</Label>
        <Input
          id="iam-role-duration"
          inputMode="numeric"
          value={s}
          onChange={(ev) => setDuration(ev.target.value)}
          aria-invalid={bad}
        />
        <p className={bad ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
          Between 3600 (1 hour) and 43200 (12 hours).
        </p>
      </div>
      <Button className="justify-self-start" disabled={!changed || bad || update.isPending}>
        {update.isPending && <Spinner />} Save
      </Button>
    </form>
  );
}

function TagsPanel({ kind, name }: { kind: "role" | "user"; name: string }) {
  const Name = PRINCIPALS[kind].name;
  const cap = kind === "role" ? "Role" : "User";
  const tags = useOp<{ Tags?: { Key: string; Value: string }[] }>("iam", `List${cap}Tags`, { [Name]: name });
  const add = useMutateOp("iam", `Tag${cap}`);
  const remove = useMutateOp("iam", `Untag${cap}`);
  const [key, setKey] = useState("");
  const [value, setValue] = useState("");
  const list = [...(tags.data?.Tags ?? [])].sort((a, b) => a.Key.localeCompare(b.Key));
  return (
    <section aria-labelledby="iam-tags">
      <h2 id="iam-tags" className="mb-2 text-sm font-medium">
        Tags
      </h2>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Input
          className="w-44"
          placeholder="key"
          aria-label="Tag key"
          value={key}
          onChange={(e) => setKey(e.target.value)}
        />
        <Input
          className="w-56"
          placeholder="value"
          aria-label="Tag value"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <Button
          disabled={!key.trim() || add.isPending}
          onClick={() =>
            add.mutate(
              { [Name]: name, Tags: [{ Key: key.trim(), Value: value }] },
              {
                onSuccess: () => {
                  setKey("");
                  setValue("");
                },
              },
            )
          }
        >
          Add tag
        </Button>
      </div>
      {list.length === 0 ? (
        <p className="text-sm text-muted-foreground">No tags.</p>
      ) : (
        <Table>
          <THead>
            <TR>
              <TH>Key</TH>
              <TH>Value</TH>
              <TH />
            </TR>
          </THead>
          <TBody>
            {list.map((t) => (
              <TR key={t.Key}>
                <TD>{t.Key}</TD>
                <TD>{t.Value}</TD>
                <TD className="text-right">
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Remove tag ${t.Key}`}
                    onClick={() => remove.mutate({ [Name]: name, TagKeys: [t.Key] })}
                  >
                    <Trash2 className="text-destructive" />
                  </Button>
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
    </section>
  );
}

function DeleteTab({ kind, name }: { kind: Principal; name: string }) {
  const { tid } = useTarget();
  const run = useRunOp();
  const [confirm, setConfirm] = useState(false);
  const what =
    kind === "role"
      ? "its attached policies are detached and its inline policies deleted"
      : kind === "user"
        ? "its access keys are deleted, it leaves its groups and its policies are removed"
        : "its members are removed from it and its policies are removed";
  return (
    <>
      <Card>
        <CardContent className="grid gap-3 pt-4">
          <p className="text-sm text-muted-foreground">
            IAM keeps a {kind} until it is empty, so first {what}.
          </p>
          <Button
            variant="outline"
            className="justify-self-start text-destructive-text"
            onClick={() => setConfirm(true)}
          >
            <Trash2 /> Delete {kind}
          </Button>
        </CardContent>
      </Card>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`Delete “${name}”?`}
        description="This cannot be undone."
        typeToConfirm={name}
        onConfirm={async () => {
          try {
            await emptyAndDelete((op, input) => run("iam", op, input, { invalidate: false }), kind, name);
          } catch (e) {
            // Part of it may be done already (the policies detached): say what stopped it, and leave the page as it is.
            toast.error(`Could not delete ${kind} “${name}”: ${(e as Error).message}`);
            return;
          }
          hardNavigate(listHref(`/t/${tid}`, PRINCIPALS[kind].tab));
        }}
      />
    </>
  );
}
