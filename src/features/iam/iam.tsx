"use client";
import { KeyRound, Plus } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";

import { CodeEditor } from "@/components/code-editor";
import { EmptyState, PageHeader, Spinner } from "@/components/common";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useMutateOp } from "@/lib/aws-client";
import { timeAgo } from "@/lib/utils";

import { type PolicyScope, useEntities } from "./entities";
import {
  EXAMPLE_POLICY,
  iamHref,
  type Kind,
  type Tab,
  tabOf,
  TRUST_SERVICES,
  trustPolicyFor,
  validateDocument,
  validateName,
} from "./logic";

const KIND_OF: Record<Tab, Kind> = { roles: "role", users: "user", groups: "group", policies: "policy" };
const NOUN: Record<Kind, string> = { role: "role", user: "user", group: "group", policy: "policy" };

export function IamHome({ tab: rawTab }: { tab?: string }) {
  const { tid } = useTarget();
  const pathname = usePathname();
  const params = useSearchParams();
  // The tab lives in the URL, but a click only rewrites it in place: asking
  // the server for the page again on every tab would blank the title for a moment.
  const tab = tabOf(params.get("tab") ?? rawTab);
  return (
    <div className="mx-auto w-full max-w-5xl p-6">
      <PageHeader
        title="IAM"
        description="Who can do what: roles, users, groups and the policies that grant permissions."
      />
      <Tabs value={tab} onValueChange={(v) => window.history.replaceState(null, "", `${pathname}?tab=${v}`)}>
        <TabsList>
          <TabsTrigger value="roles">Roles</TabsTrigger>
          <TabsTrigger value="users">Users</TabsTrigger>
          <TabsTrigger value="groups">Groups</TabsTrigger>
          <TabsTrigger value="policies">Policies</TabsTrigger>
        </TabsList>
        {(["roles", "users", "groups", "policies"] as const).map((t) => (
          <TabsContent key={t} value={t}>
            {t === tab && <EntityList tid={tid} tab={t} />}
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}

function EntityList({ tid, tab }: { tid: string; tab: Tab }) {
  const kind = KIND_OF[tab];
  const base = `/t/${tid}`;
  const router = useRouter();
  const [scope, setScope] = useState<PolicyScope>("Local");
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const list = useEntities(kind, scope);
  const q = search.trim().toLowerCase();
  const items = useMemo(
    () => (list.data?.items ?? []).filter((e) => !q || e.name.toLowerCase().includes(q)),
    [list.data, q],
  );
  const total = list.data?.items.length ?? 0;
  const newButton = (
    <Button onClick={() => setCreating(true)}>
      <Plus /> Create {NOUN[kind]}
    </Button>
  );

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Input
          className="max-w-xs"
          placeholder={`Search ${tab}`}
          aria-label={`Search ${tab}`}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {kind === "policy" && (
          <Select
            className="w-44"
            aria-label="Policies shown"
            value={scope}
            onChange={(e) => setScope(e.target.value as PolicyScope)}
          >
            <option value="Local">Your policies</option>
            <option value="AWS">AWS managed</option>
          </Select>
        )}
        <div className="ml-auto">{newButton}</div>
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
      ) : total === 0 ? (
        <EmptyState
          icon={<KeyRound />}
          title={kind === "policy" && scope === "AWS" ? "No AWS managed policies" : `No ${tab}`}
          description={
            kind === "role"
              ? "A role is an identity a service (such as Lambda) assumes to get permissions."
              : kind === "user"
                ? "A user is a person or program with its own access keys."
                : kind === "group"
                  ? "A group gives the same permissions to several users."
                  : "A policy lists what is allowed or denied."
          }
          action={newButton}
        />
      ) : (
        <Table>
          <THead>
            <TR>
              <TH>Name</TH>
              {kind === "role" && <TH>Description</TH>}
              {kind === "policy" && <TH>Attached to</TH>}
              <TH>{kind === "policy" ? "Updated" : "Created"}</TH>
            </TR>
          </THead>
          <TBody>
            {items.map((e) => (
              <TR key={e.arn}>
                <TD>
                  <Link
                    className="font-medium text-primary hover:underline"
                    href={iamHref(base, kind, kind === "policy" ? e.arn : e.name)}
                  >
                    {e.name}
                  </Link>
                  {kind === "policy" && scope === "AWS" && (
                    <Badge variant="outline" className="ml-2">
                      AWS managed
                    </Badge>
                  )}
                </TD>
                {kind === "role" && <TD className="text-muted-foreground">{e.note}</TD>}
                {kind === "policy" && <TD className="text-muted-foreground">{e.note}</TD>}
                <TD className="text-muted-foreground" title={e.updated ?? e.created}>
                  {timeAgo(e.updated ?? e.created)}
                </TD>
              </TR>
            ))}
            {items.length === 0 && (
              <TR>
                <TD colSpan={3} className="text-muted-foreground">
                  No {NOUN[kind]} matches “{search}”.
                </TD>
              </TR>
            )}
          </TBody>
        </Table>
      )}
      {list.data?.truncated && (
        <p className="mt-2 text-xs text-muted-foreground">
          Showing the first {total}; search by name to find the rest.
        </p>
      )}
      <CreateDialog
        kind={kind}
        open={creating}
        onOpenChange={setCreating}
        onCreated={(name) => router.push(iamHref(base, kind, name))}
      />
    </div>
  );
}

function CreateDialog({
  kind,
  open,
  onOpenChange,
  onCreated,
}: {
  kind: Kind;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onCreated: (idOrName: string) => void;
}) {
  const { tid } = useTarget();
  const createRole = useMutateOp<{ Role?: { RoleName?: string } }>("iam", "CreateRole");
  const createUser = useMutateOp("iam", "CreateUser");
  const createGroup = useMutateOp("iam", "CreateGroup");
  const createPolicy = useMutateOp<{ Policy?: { Arn?: string } }>("iam", "CreatePolicy");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [service, setService] = useState<string>(TRUST_SERVICES[0]);
  const [document, setDocument] = useState(trustPolicyFor(TRUST_SERVICES[0]));
  const nameError = name ? validateName(kind, name) : null;
  const docError = kind === "role" || kind === "policy" ? validateDocument(document, kind === "role") : null;
  const pending = createRole.isPending || createUser.isPending || createGroup.isPending || createPolicy.isPending;
  const noun = NOUN[kind];

  const reset = () => {
    setName("");
    setDescription("");
    setService(TRUST_SERVICES[0]);
    setDocument(kind === "policy" ? EXAMPLE_POLICY : trustPolicyFor(TRUST_SERVICES[0]));
  };
  // The editor starts with the document that fits what is being made.
  const [lastKind, setLastKind] = useState(kind);
  if (lastKind !== kind) {
    setLastKind(kind);
    setDocument(kind === "policy" ? EXAMPLE_POLICY : trustPolicyFor(TRUST_SERVICES[0]));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const desc = description.trim() ? { Description: description.trim() } : {};
    try {
      if (kind === "role") {
        await createRole.mutateAsync({ RoleName: name, AssumeRolePolicyDocument: document, ...desc });
        onCreated(name);
      } else if (kind === "user") {
        await createUser.mutateAsync({ UserName: name });
        onCreated(name);
      } else if (kind === "group") {
        await createGroup.mutateAsync({ GroupName: name });
        onCreated(name);
      } else {
        const out = await createPolicy.mutateAsync({ PolicyName: name, PolicyDocument: document, ...desc });
        onCreated(out.Policy?.Arn ?? name);
      }
      onOpenChange(false);
      reset();
    } catch {
      // the hook already toasted the failure
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange} key={tid}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Create {noun}</DialogTitle>
          <DialogDescription>
            {kind === "role"
              ? "Choose who may assume the role. Add permissions on the next screen."
              : kind === "policy"
                ? "A policy lists what is allowed or denied. Attach it to a role, user or group afterwards."
                : `Add permissions to the ${noun} on the next screen.`}
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-3" onSubmit={submit}>
          <div className="grid gap-1.5">
            <Label htmlFor="iam-name">Name</Label>
            <Input
              id="iam-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
              aria-invalid={!!nameError}
            />
            {nameError && <p className="text-xs text-destructive">{nameError}</p>}
          </div>
          {(kind === "role" || kind === "policy") && (
            <div className="grid gap-1.5">
              <Label htmlFor="iam-desc">Description (optional)</Label>
              <Input id="iam-desc" value={description} onChange={(e) => setDescription(e.target.value)} />
            </div>
          )}
          {kind === "role" && (
            <div className="grid gap-1.5">
              <Label htmlFor="iam-service">Trusted service</Label>
              <Select
                id="iam-service"
                value={service}
                onChange={(e) => {
                  setService(e.target.value);
                  setDocument(trustPolicyFor(e.target.value));
                }}
              >
                {TRUST_SERVICES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </Select>
            </div>
          )}
          {(kind === "role" || kind === "policy") && (
            <div className="grid gap-1.5">
              <Label>{kind === "role" ? "Trust policy" : "Policy document"}</Label>
              <CodeEditor
                value={document}
                onChange={setDocument}
                height="200px"
                label={kind === "role" ? "Trust policy" : "Policy document"}
              />
              {docError && name && <p className="text-xs text-destructive">{docError}</p>}
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button disabled={!name || !!nameError || !!docError || pending}>{pending && <Spinner />} Create</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
