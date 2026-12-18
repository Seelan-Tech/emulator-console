"use client";
import { KeyRound, Trash2 } from "lucide-react";
import { useState } from "react";

import { CopyButton, Spinner } from "@/components/common";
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
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { useMutateOp, useOp } from "@/lib/aws-client";
import { timeAgo } from "@/lib/utils";

type Created = { AccessKey?: { AccessKeyId?: string; SecretAccessKey?: string } };

// A user's access keys. The secret of a new key is shown once, in the dialog that follows creating it, and never kept.
export function AccessKeysTab({ user }: { user: string }) {
  const keys = useOp<{ AccessKeyMetadata?: { AccessKeyId: string; Status: string; CreateDate?: string }[] }>(
    "iam",
    "ListAccessKeys",
    { UserName: user },
  );
  const create = useMutateOp<Created>("iam", "CreateAccessKey");
  const update = useMutateOp("iam", "UpdateAccessKey");
  const remove = useMutateOp("iam", "DeleteAccessKey");
  const [fresh, setFresh] = useState<Created["AccessKey"] | null>(null);
  const list = keys.data?.AccessKeyMetadata ?? [];

  return (
    <div>
      <div className="mb-3 flex items-center gap-3">
        <Button
          disabled={list.length >= 2 || create.isPending}
          onClick={() => create.mutate({ UserName: user }, { onSuccess: (out) => setFresh(out.AccessKey ?? null) })}
        >
          {create.isPending ? <Spinner /> : <KeyRound />} Create access key
        </Button>
        {list.length >= 2 && <span className="text-xs text-muted-foreground">A user can have two access keys.</span>}
      </div>
      {keys.isError ? (
        <p className="text-sm text-destructive" role="alert">
          {keys.error.message}
        </p>
      ) : list.length === 0 ? (
        <p className="text-sm text-muted-foreground">No access keys.</p>
      ) : (
        <Table>
          <THead>
            <TR>
              <TH>Access key ID</TH>
              <TH>Status</TH>
              <TH>Created</TH>
              <TH />
            </TR>
          </THead>
          <TBody>
            {list.map((k) => (
              <TR key={k.AccessKeyId}>
                <TD className="font-mono text-xs">{k.AccessKeyId}</TD>
                <TD>
                  <Badge variant={k.Status === "Active" ? "success" : "default"}>{k.Status}</Badge>
                </TD>
                <TD className="text-muted-foreground" title={k.CreateDate}>
                  {timeAgo(k.CreateDate)}
                </TD>
                <TD className="text-right">
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={update.isPending}
                    onClick={() =>
                      update.mutate({
                        UserName: user,
                        AccessKeyId: k.AccessKeyId,
                        Status: k.Status === "Active" ? "Inactive" : "Active",
                      })
                    }
                  >
                    {k.Status === "Active" ? "Deactivate" : "Activate"}
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Delete ${k.AccessKeyId}`}
                    onClick={() => remove.mutate({ UserName: user, AccessKeyId: k.AccessKeyId })}
                  >
                    <Trash2 className="text-destructive" />
                  </Button>
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
      <Dialog open={!!fresh} onOpenChange={(v) => !v && setFresh(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Access key created</DialogTitle>
            <DialogDescription>Copy the secret now: it is not shown again.</DialogDescription>
          </DialogHeader>
          <dl className="grid gap-2 text-sm">
            <div>
              <dt className="text-xs text-muted-foreground">Access key ID</dt>
              <dd className="flex items-center gap-1 font-mono">
                {fresh?.AccessKeyId}
                {fresh?.AccessKeyId && <CopyButton value={fresh.AccessKeyId} label="Copy access key ID" />}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Secret access key</dt>
              <dd className="flex items-center gap-1 font-mono break-all">
                {fresh?.SecretAccessKey}
                {fresh?.SecretAccessKey && <CopyButton value={fresh.SecretAccessKey} label="Copy secret access key" />}
              </dd>
            </div>
          </dl>
          <DialogFooter>
            <Button onClick={() => setFresh(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
