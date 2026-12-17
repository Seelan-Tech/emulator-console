"use client";
import { useQuery } from "@tanstack/react-query";
import { Folder, Plus, Settings2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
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
import { callOp, useMutateOp } from "@/lib/aws-client";
import { fetchPages } from "@/lib/paging";
import { timeAgo } from "@/lib/utils";

import {
  cleanPath,
  crumbs,
  folderHref,
  level,
  PARAMETER_TYPES,
  parameterHref,
  type ParameterType,
  TYPE_HELP,
  validateParameterName,
} from "./logic";

export type Parameter = {
  Name?: string;
  ARN?: string;
  Type?: string;
  Description?: string;
  Version?: number;
  Tier?: string;
  LastModifiedDate?: string;
};
type Page = { Parameters?: Parameter[]; NextToken?: string };

const MAX_PAGES = 20;

// Every parameter of the target (50 a page), cached under [tid, "ssm"] so a write refreshes them.
export function useParameters() {
  const { tid, region } = useTarget();
  return useQuery({
    queryKey: [tid, "ssm", "all-parameters", region],
    queryFn: () =>
      fetchPages(
        (NextToken) => callOp<Page>(tid, "ssm", "DescribeParameters", { MaxResults: 50, NextToken }, region),
        (p) => ({ items: p.Parameters ?? [], next: p.NextToken }),
        MAX_PAGES,
      ),
  });
}

export const typeVariant = (t: string | undefined) => (t === "SecureString" ? "warning" : "default");

export function ParametersList({ path: rawPath }: { path?: string }) {
  const { tid } = useTarget();
  const base = `/t/${tid}`;
  const router = useRouter();
  const path = cleanPath(rawPath);
  const list = useParameters();
  const create = useMutateOp("ssm", "PutParameter");
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [type, setType] = useState<ParameterType>("String");
  const [description, setDescription] = useState("");
  const [value, setValue] = useState("");
  const nameError = name ? validateParameterName(name) : null;
  const all = useMemo(() => list.data?.items ?? [], [list.data]);
  const q = search.trim().toLowerCase();
  const view = useMemo(() => (q ? null : level(all, path)), [all, path, q]);
  const found = useMemo(
    () =>
      q
        ? all
            .filter((p) => (p.Name ?? "").toLowerCase().includes(q))
            .sort((a, b) => (a.Name ?? "").localeCompare(b.Name ?? ""))
        : [],
    [all, q],
  );

  const open = () => {
    setName(path ? `${path}/` : "/");
    setCreating(true);
  };
  const newButton = (
    <Button onClick={open}>
      <Plus /> Create parameter
    </Button>
  );
  const rows = view ? view.items : found;

  return (
    <div className="mx-auto w-full max-w-5xl p-6">
      <PageHeader
        title="Parameter Store"
        description="Configuration values and secrets, organised in paths and versioned."
        actions={newButton}
      />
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
      ) : all.length === 0 ? (
        <EmptyState
          icon={<Settings2 />}
          title="No parameters"
          description="Create a parameter to store a setting your functions and services can read, such as /app/db/host."
          action={newButton}
        />
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <Input
              className="max-w-xs"
              placeholder="Search all parameters"
              aria-label="Search parameters"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {!q && (
              <nav aria-label="Path" className="flex flex-wrap items-center gap-1 text-sm">
                <Link className="text-primary hover:underline" href={folderHref(base, "")}>
                  All
                </Link>
                {crumbs(path).map((c) => (
                  <span key={c.path} className="flex items-center gap-1">
                    <span className="text-muted-foreground">/</span>
                    <Link className="text-primary hover:underline" href={folderHref(base, c.path)}>
                      {c.name}
                    </Link>
                  </span>
                ))}
              </nav>
            )}
          </div>
          <Table>
            <THead>
              <TR>
                <TH>Name</TH>
                <TH>Type</TH>
                <TH>Version</TH>
                <TH>Last modified</TH>
                <TH>Description</TH>
              </TR>
            </THead>
            <TBody>
              {view?.folders.map((f) => (
                <TR key={f.path}>
                  <TD>
                    <Link
                      className="flex items-center gap-2 font-medium text-primary hover:underline"
                      href={folderHref(base, f.path)}
                    >
                      <Folder className="size-4" /> {f.name}/
                    </Link>
                  </TD>
                  <TD colSpan={4} className="text-muted-foreground">
                    {f.count} parameter{f.count === 1 ? "" : "s"}
                  </TD>
                </TR>
              ))}
              {rows.map((p) => (
                <TR key={p.Name}>
                  <TD>
                    <Link
                      className="font-medium text-primary hover:underline"
                      href={parameterHref(base, p.Name!)}
                      title={p.Name}
                    >
                      {view ? (p.Name ?? "").split("/").filter(Boolean).pop() : p.Name}
                    </Link>
                  </TD>
                  <TD>
                    <Badge variant={typeVariant(p.Type)}>{p.Type}</Badge>
                  </TD>
                  <TD className="text-muted-foreground">{p.Version}</TD>
                  <TD className="text-muted-foreground" title={p.LastModifiedDate}>
                    {timeAgo(p.LastModifiedDate)}
                  </TD>
                  <TD className="text-muted-foreground">{p.Description}</TD>
                </TR>
              ))}
              {rows.length === 0 && (!view || view.folders.length === 0) && (
                <TR>
                  <TD colSpan={5} className="text-muted-foreground">
                    {q ? `No parameter matches “${search}”.` : "Nothing here."}
                  </TD>
                </TR>
              )}
            </TBody>
          </Table>
          {list.data!.truncated && (
            <p className="mt-2 text-xs text-muted-foreground">
              Showing the first {all.length} parameters; search by name to find the rest.
            </p>
          )}
        </>
      )}

      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create parameter</DialogTitle>
            <DialogDescription>{TYPE_HELP[type]}</DialogDescription>
          </DialogHeader>
          <form
            className="grid gap-3"
            onSubmit={async (e) => {
              e.preventDefault();
              await create
                .mutateAsync({
                  Name: name,
                  Type: type,
                  Value: value,
                  ...(description.trim() ? { Description: description.trim() } : {}),
                })
                .then(
                  () => {
                    setCreating(false);
                    setValue("");
                    setDescription("");
                    router.push(parameterHref(base, name));
                  },
                  () => {},
                );
            }}
          >
            <div className="grid gap-1.5">
              <Label htmlFor="ssm-name">Name</Label>
              <Input
                id="ssm-name"
                placeholder="/app/db/host"
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoFocus
                aria-invalid={!!nameError}
              />
              {nameError && <p className="text-xs text-destructive">{nameError}</p>}
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="ssm-type">Type</Label>
              <Select id="ssm-type" value={type} onChange={(e) => setType(e.target.value as ParameterType)}>
                {PARAMETER_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="ssm-desc">Description (optional)</Label>
              <Input id="ssm-desc" value={description} onChange={(e) => setDescription(e.target.value)} />
            </div>
            <div className="grid gap-1.5">
              <Label>Value</Label>
              <CodeEditor value={value} onChange={setValue} language="text" height="120px" />
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setCreating(false)}>
                Cancel
              </Button>
              <Button disabled={!name || !!nameError || !value || create.isPending}>
                {create.isPending && <Spinner />} Create
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
