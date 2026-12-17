"use client";
import { useQuery } from "@tanstack/react-query";
import { Eye, EyeOff, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { CodeEditor } from "@/components/code-editor";
import { ConfirmDialog, CopyButton, EmptyState, PageHeader, Spinner } from "@/components/common";
import { useTarget } from "@/components/target-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input, Label, Select } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { callOp, useMutateOp, useOp } from "@/lib/aws-client";
import { hardNavigate } from "@/lib/navigation";
import { timeAgo } from "@/lib/utils";

import { folderHref, mask, prettyValue } from "./logic";
import { type Parameter, typeVariant } from "./parameters";

type History = Parameter & { Value?: string; Labels?: string[] };

export function ParameterView({ name }: { name: string }) {
  const { tid, region } = useTarget();
  // Exact match: a name filter with Equals, so a parameter that is only a prefix of others is not picked.
  const found = useQuery({
    queryKey: [tid, "ssm", "parameter", name, region],
    queryFn: async () =>
      (
        await callOp<{ Parameters?: Parameter[] }>(
          tid,
          "ssm",
          "DescribeParameters",
          { ParameterFilters: [{ Key: "Name", Option: "Equals", Values: [name] }] },
          region,
        )
      ).Parameters?.find((p) => p.Name === name) ?? null,
  });
  const p = found.data;
  const parent = name.split("/").filter(Boolean).slice(0, -1);

  return (
    <div className="mx-auto w-full max-w-5xl p-6">
      <PageHeader
        title={name}
        description={p?.Description || undefined}
        actions={p && <Badge variant={typeVariant(p.Type)}>{p.Type}</Badge>}
      >
        <Link
          href={folderHref(`/t/${tid}`, parent.length ? `/${parent.join("/")}` : "")}
          className="mb-1 inline-block text-sm text-muted-foreground hover:text-foreground"
        >
          ← Parameter Store{parent.length ? ` /${parent.join("/")}` : ""}
        </Link>
      </PageHeader>
      {found.isLoading ? (
        <Skeleton className="h-40" />
      ) : found.isError ? (
        <p className="text-sm text-destructive" role="alert">
          {found.error.message}
        </p>
      ) : !p ? (
        <EmptyState
          title="This parameter does not exist"
          description="It may have been deleted, or it is in another region."
          action={
            <Button asChild variant="outline">
              <Link href={`/t/${tid}/ssm`}>Back to parameters</Link>
            </Button>
          }
        />
      ) : (
        <>
          <div className="mb-4 grid gap-1 text-xs text-muted-foreground">
            <span className="flex items-center gap-1 font-mono">
              {p.ARN}
              {p.ARN && <CopyButton value={p.ARN} label="Copy ARN" />}
            </span>
            <span>
              Version {p.Version} · {p.Tier} tier · modified {timeAgo(p.LastModifiedDate)}
            </span>
          </div>
          <Tabs defaultValue="value">
            <TabsList>
              <TabsTrigger value="value">Value</TabsTrigger>
              <TabsTrigger value="history">History</TabsTrigger>
              <TabsTrigger value="tags">Tags</TabsTrigger>
              <TabsTrigger value="danger">Delete</TabsTrigger>
            </TabsList>
            <TabsContent value="value">
              <ValueTab p={p} />
            </TabsContent>
            <TabsContent value="history">
              <HistoryTab p={p} />
            </TabsContent>
            <TabsContent value="tags">
              <TagsTab name={name} />
            </TabsContent>
            <TabsContent value="danger">
              <DeleteTab name={name} />
            </TabsContent>
          </Tabs>
        </>
      )}
    </div>
  );
}

function ValueTab({ p }: { p: Parameter }) {
  const { tid, region } = useTarget();
  const name = p.Name!;
  const secure = p.Type === "SecureString";
  const put = useMutateOp("ssm", "PutParameter");
  // A plain parameter is read at once; a SecureString only when asked (and decrypted by the emulator then).
  const plain = useOp<{ Parameter?: { Value?: string } }>(
    "ssm",
    "GetParameter",
    { Name: name, WithDecryption: false },
    { enabled: !secure },
  );
  const [revealed, setRevealed] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [description, setDescription] = useState<string | null>(null);
  const current = secure ? revealed : (plain.data?.Parameter?.Value ?? null);
  const shown = current === null ? null : prettyValue(current, p.Type);
  const text = draft ?? current ?? "";
  const changed = draft !== null && draft !== current;
  const descChanged = description !== null && description !== (p.Description ?? "");

  async function reveal() {
    if (revealed !== null) return setRevealed(null);
    setLoading(true);
    try {
      const v = await callOp<{ Parameter?: { Value?: string } }>(
        tid,
        "ssm",
        "GetParameter",
        { Name: name, WithDecryption: true },
        region,
      );
      setRevealed(v.Parameter?.Value ?? "");
    } catch (e) {
      toast.error((e as Error).message);
    }
    setLoading(false);
  }

  return (
    <div className="grid gap-5">
      <Card>
        <CardContent className="grid gap-3 pt-4">
          {secure && (
            <div className="flex items-center gap-2">
              <Button variant="outline" onClick={() => void reveal()} disabled={loading}>
                {loading ? <Spinner /> : revealed !== null ? <EyeOff /> : <Eye />}{" "}
                {revealed !== null ? "Hide value" : "Reveal value"}
              </Button>
              {revealed !== null && <CopyButton value={revealed} label="Copy value" />}
            </div>
          )}
          {!secure && current !== null && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              {shown!.kind === "json" ? "JSON" : shown!.kind === "list" ? "One value per line" : "Text"}
              <CopyButton value={current} label="Copy value" />
            </div>
          )}
          {shown ? (
            <pre
              className="max-h-72 overflow-auto rounded-md border bg-muted/40 p-3 text-xs"
              data-testid="parameter-value"
            >
              {shown.text}
            </pre>
          ) : secure ? (
            <div className="font-mono text-sm text-muted-foreground" aria-label="Hidden value">
              {mask("secure value")}
            </div>
          ) : plain.isLoading ? (
            <Skeleton className="h-16" />
          ) : null}
        </CardContent>
      </Card>
      <Card>
        <CardContent className="grid gap-3 pt-4">
          <Label>New version</Label>
          <CodeEditor value={text} onChange={setDraft} language="text" height="120px" />
          <div className="grid max-w-md gap-1.5">
            <Label htmlFor="ssm-new-desc">Description</Label>
            <Input
              id="ssm-new-desc"
              value={description ?? p.Description ?? ""}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          <p className="text-xs text-muted-foreground">
            Saved as version {(p.Version ?? 0) + 1}; earlier versions stay in History.
          </p>
          <Button
            className="justify-self-start"
            disabled={!(changed || descChanged) || !text || put.isPending}
            onClick={() =>
              put.mutate(
                {
                  Name: name,
                  Type: p.Type,
                  Value: text,
                  Overwrite: true,
                  ...((description ?? p.Description) ? { Description: description ?? p.Description } : {}),
                },
                {
                  onSuccess: () => {
                    setDraft(null);
                    setDescription(null);
                    setRevealed(null);
                    toast.success("New version saved");
                  },
                },
              )
            }
          >
            {put.isPending && <Spinner />} Save new version
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}

function HistoryTab({ p }: { p: Parameter }) {
  const name = p.Name!;
  const secure = p.Type === "SecureString";
  const [show, setShow] = useState(false);
  const history = useOp<{ Parameters?: History[] }>("ssm", "GetParameterHistory", {
    Name: name,
    WithDecryption: secure && show,
    MaxResults: 50,
  });
  const label = useMutateOp<{ InvalidLabels?: string[] }>("ssm", "LabelParameterVersion");
  const unlabel = useMutateOp("ssm", "UnlabelParameterVersion");
  const [version, setVersion] = useState("");
  const [text, setText] = useState("");
  const versions = [...(history.data?.Parameters ?? [])].sort((a, b) => (b.Version ?? 0) - (a.Version ?? 0));
  const target = version || String(versions[0]?.Version ?? "");

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor="lbl-version" className="sr-only">
          Version to label
        </Label>
        <Select id="lbl-version" className="w-32" value={target} onChange={(e) => setVersion(e.target.value)}>
          {versions.map((v) => (
            <option key={v.Version} value={v.Version}>
              Version {v.Version}
            </option>
          ))}
        </Select>
        <Input
          className="w-44"
          placeholder="label, e.g. prod"
          aria-label="Label"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <Button
          disabled={!text.trim() || !target || label.isPending}
          onClick={() =>
            label.mutate(
              { Name: name, ParameterVersion: Number(target), Labels: [text.trim()] },
              {
                onSuccess: (out) => {
                  if (out.InvalidLabels?.length) toast.error(`Not a valid label: ${out.InvalidLabels.join(", ")}`);
                  else setText("");
                },
              },
            )
          }
        >
          Add label
        </Button>
        {secure && (
          <label className="ml-auto flex items-center gap-2 text-sm text-muted-foreground">
            <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Show values
          </label>
        )}
      </div>
      {history.isLoading ? (
        <Skeleton className="h-24" />
      ) : history.isError ? (
        <p className="text-sm text-destructive" role="alert">
          {history.error.message}
        </p>
      ) : (
        <Table>
          <THead>
            <TR>
              <TH>Version</TH>
              <TH>Value</TH>
              <TH>Labels</TH>
              <TH>Modified</TH>
            </TR>
          </THead>
          <TBody>
            {versions.map((v) => (
              <TR key={v.Version}>
                <TD>{v.Version}</TD>
                <TD className="max-w-xs truncate font-mono text-xs" title={secure && !show ? undefined : v.Value}>
                  {secure && !show ? mask("value") : v.Value}
                </TD>
                <TD>
                  <div className="flex flex-wrap gap-1">
                    {(v.Labels ?? []).map((l) => (
                      <Badge key={l} variant="outline" className="gap-1">
                        {l}
                        <button
                          type="button"
                          aria-label={`Remove label ${l} from version ${v.Version}`}
                          onClick={() => unlabel.mutate({ Name: name, ParameterVersion: v.Version, Labels: [l] })}
                        >
                          <X className="size-3" />
                        </button>
                      </Badge>
                    ))}
                  </div>
                </TD>
                <TD className="text-muted-foreground" title={v.LastModifiedDate}>
                  {timeAgo(v.LastModifiedDate)}
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
    </div>
  );
}

function TagsTab({ name }: { name: string }) {
  const ref = { ResourceType: "Parameter", ResourceId: name };
  const tags = useOp<{ TagList?: { Key: string; Value: string }[] }>("ssm", "ListTagsForResource", ref);
  const add = useMutateOp("ssm", "AddTagsToResource");
  const remove = useMutateOp("ssm", "RemoveTagsFromResource");
  const [key, setKey] = useState("");
  const [value, setValue] = useState("");
  const list = [...(tags.data?.TagList ?? [])].sort((a, b) => a.Key.localeCompare(b.Key));
  return (
    <div>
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
              { ...ref, Tags: [{ Key: key.trim(), Value: value }] },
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
                    onClick={() => remove.mutate({ ...ref, TagKeys: [t.Key] })}
                  >
                    <Trash2 className="text-destructive" />
                  </Button>
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
    </div>
  );
}

function DeleteTab({ name }: { name: string }) {
  const { tid } = useTarget();
  const del = useMutateOp("ssm", "DeleteParameter");
  const [confirm, setConfirm] = useState(false);
  return (
    <>
      <Card>
        <CardContent className="grid gap-3 pt-4">
          <p className="text-sm text-muted-foreground">Deleting a parameter removes all its versions.</p>
          <Button
            variant="outline"
            className="justify-self-start text-destructive-text"
            onClick={() => setConfirm(true)}
          >
            <Trash2 /> Delete parameter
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
          await del.mutateAsync({ Name: name });
          hardNavigate(`/t/${tid}/ssm`);
        }}
      />
    </>
  );
}
