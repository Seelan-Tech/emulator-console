"use client";
import { Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { useTarget } from "@/components/target-context";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { useMutateOp, useOp } from "@/lib/aws-client";

import { useEntities } from "./entities";
import { iamHref } from "./logic";

// Which users are in a group (on a group), or which groups a user is in (on a user). One add/remove pair serves both.
export function MembershipTab({ kind, name }: { kind: "user" | "group"; name: string }) {
  const { tid } = useTarget();
  const base = `/t/${tid}`;
  const isGroup = kind === "group";
  const members = useOp<{ Users?: { UserName: string }[]; Groups?: { GroupName: string }[] }>(
    "iam",
    isGroup ? "GetGroup" : "ListGroupsForUser",
    isGroup ? { GroupName: name } : { UserName: name },
  );
  const candidates = useEntities(isGroup ? "user" : "group");
  const add = useMutateOp("iam", "AddUserToGroup");
  const remove = useMutateOp("iam", "RemoveUserFromGroup");
  const [pick, setPick] = useState("");
  const current = isGroup
    ? (members.data?.Users ?? []).map((u) => u.UserName)
    : (members.data?.Groups ?? []).map((g) => g.GroupName);
  const free = (candidates.data?.items ?? []).filter((e) => !current.includes(e.name));
  const pair = (other: string) =>
    isGroup ? { GroupName: name, UserName: other } : { UserName: name, GroupName: other };
  const other = isGroup ? "user" : "group";

  return (
    <div>
      <form
        className="mb-3 flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate(pair(pick), { onSuccess: () => setPick("") });
        }}
      >
        <Select
          className="w-64"
          aria-label={isGroup ? "User to add" : "Group to join"}
          value={pick}
          onChange={(e) => setPick(e.target.value)}
        >
          <option value="">{isGroup ? "Choose a user" : "Choose a group"}</option>
          {free.map((e) => (
            <option key={e.name} value={e.name}>
              {e.name}
            </option>
          ))}
        </Select>
        <Button disabled={!pick || add.isPending}>
          <Plus /> {isGroup ? "Add user" : "Join group"}
        </Button>
      </form>
      {members.isError ? (
        <p className="text-sm text-destructive" role="alert">
          {members.error.message}
        </p>
      ) : current.length === 0 ? (
        <p className="text-sm text-muted-foreground">{isGroup ? "No users in this group." : "Not in any group."}</p>
      ) : (
        <Table>
          <THead>
            <TR>
              <TH>{isGroup ? "User" : "Group"}</TH>
              <TH />
            </TR>
          </THead>
          <TBody>
            {current.map((n) => (
              <TR key={n}>
                <TD>
                  <Link className="font-medium text-primary hover:underline" href={iamHref(base, other, n)}>
                    {n}
                  </Link>
                </TD>
                <TD className="text-right">
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Remove ${n}`}
                    disabled={remove.isPending}
                    onClick={() => remove.mutate(pair(n))}
                  >
                    Remove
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
