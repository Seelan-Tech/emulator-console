"use client";
import { Trash2 } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { useMutateOp, useOp } from "@/lib/aws-client";

export function TagsTab({ keyId }: { keyId: string }) {
  const tags = useOp<{ Tags?: { TagKey: string; TagValue: string }[] }>("kms", "ListResourceTags", { KeyId: keyId });
  const add = useMutateOp("kms", "TagResource");
  const remove = useMutateOp("kms", "UntagResource");
  const [key, setKey] = useState("");
  const [value, setValue] = useState("");
  const list = [...(tags.data?.Tags ?? [])].sort((a, b) => a.TagKey.localeCompare(b.TagKey));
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
              { KeyId: keyId, Tags: [{ TagKey: key.trim(), TagValue: value }] },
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
              <TR key={t.TagKey}>
                <TD>{t.TagKey}</TD>
                <TD>{t.TagValue}</TD>
                <TD className="text-right">
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Remove tag ${t.TagKey}`}
                    onClick={() => remove.mutate({ KeyId: keyId, TagKeys: [t.TagKey] })}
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
