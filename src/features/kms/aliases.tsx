"use client";
import { Trash2 } from "lucide-react";
import { useState } from "react";

import { Spinner } from "@/components/common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { useMutateOp, useOp } from "@/lib/aws-client";

import { useKeys } from "./keys";
import { aliasName, validateAlias } from "./logic";

// The names a key answers to. An alias belongs to one key at a time, in one region.
export function AliasesTab({ keyId, readOnly }: { keyId: string; readOnly: boolean }) {
  const mine = useOp<{ Aliases?: { AliasName: string }[] }>("kms", "ListAliases", { KeyId: keyId }, { retry: false });
  const all = useKeys();
  const create = useMutateOp("kms", "CreateAlias");
  const remove = useMutateOp("kms", "DeleteAlias");
  const [typed, setTyped] = useState("");
  const list = [...(mine.data?.Aliases ?? [])].sort((a, b) => a.AliasName.localeCompare(b.AliasName));
  const taken = (all.data?.items ?? []).flatMap((k) => k.aliases);
  const error = typed.trim() ? validateAlias(typed, taken) : null;
  return (
    <div>
      {!readOnly && (
        <form
          className="mb-3 flex flex-wrap items-start gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate({ AliasName: aliasName(typed), TargetKeyId: keyId }, { onSuccess: () => setTyped("") });
          }}
        >
          <div className="grid gap-1">
            <div className="flex items-center gap-1">
              <span className="font-mono text-sm text-muted-foreground">alias/</span>
              <Input
                className="w-64"
                placeholder="my-key"
                aria-label="New alias"
                value={typed.replace(/^alias\//, "")}
                onChange={(e) => setTyped(e.target.value)}
                aria-invalid={!!error}
              />
            </div>
            {error && <p className="text-xs text-destructive">{error}</p>}
          </div>
          <Button disabled={!typed.trim() || !!error || create.isPending}>
            {create.isPending && <Spinner />} Add alias
          </Button>
        </form>
      )}
      {list.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          This key has no alias. An alias is easier to remember than an ID.
        </p>
      ) : (
        <Table>
          <THead>
            <TR>
              <TH>Alias</TH>
              <TH />
            </TR>
          </THead>
          <TBody>
            {list.map((a) => (
              <TR key={a.AliasName}>
                <TD className="font-mono text-xs">{a.AliasName}</TD>
                <TD className="text-right">
                  {!readOnly && (
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={`Delete alias ${a.AliasName}`}
                      onClick={() => remove.mutate({ AliasName: a.AliasName })}
                    >
                      <Trash2 className="text-destructive" />
                    </Button>
                  )}
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
    </div>
  );
}
