import { useQuery } from "@tanstack/react-query";

import { useTarget } from "@/components/target-context";
import { callOp } from "@/lib/aws-client";
import { fetchPages } from "@/lib/paging";

export type KeyMeta = {
  KeyId: string;
  Arn?: string;
  Description?: string;
  Enabled?: boolean;
  KeyState?: string;
  KeySpec?: string;
  KeyUsage?: string;
  KeyManager?: string;
  Origin?: string;
  CreationDate?: string;
  DeletionDate?: string;
  EncryptionAlgorithms?: string[];
  SigningAlgorithms?: string[];
  MacAlgorithms?: string[];
  MultiRegion?: boolean;
};

export type KeyRow = {
  id: string;
  meta?: KeyMeta; // missing when DescribeKey failed (the key is still listed)
  aliases: string[];
};

type KeysPage = { Keys?: { KeyId: string }[]; Truncated?: boolean; NextMarker?: string };
type AliasesPage = {
  Aliases?: { AliasName: string; TargetKeyId?: string }[];
  Truncated?: boolean;
  NextMarker?: string;
};

const MAX_PAGES = 10;
const MAX_KEYS = 200; // each one costs a DescribeKey, made one after another

// Every key with its details and aliases, cached under [tid, "kms"] so a write refreshes it. The emulator keeps a key
// "pending deletion" for good, so the list only grows; the screen hides those by default.
export function useKeys() {
  const { tid, region } = useTarget();
  return useQuery({
    queryKey: [tid, "kms", "all", region],
    queryFn: async () => {
      const keys = await fetchPages(
        (Marker) => callOp<KeysPage>(tid, "kms", "ListKeys", { Limit: 100, ...(Marker ? { Marker } : {}) }, region),
        (p) => ({ items: (p.Keys ?? []).map((k) => k.KeyId), next: p.Truncated ? p.NextMarker : undefined }),
        MAX_PAGES,
      );
      const aliases = await fetchPages(
        (Marker) =>
          callOp<AliasesPage>(tid, "kms", "ListAliases", { Limit: 100, ...(Marker ? { Marker } : {}) }, region),
        (p) => ({ items: p.Aliases ?? [], next: p.Truncated ? p.NextMarker : undefined }),
        MAX_PAGES,
      );
      const byKey = new Map<string, string[]>();
      for (const a of aliases.items) {
        if (!a.TargetKeyId) continue;
        byKey.set(a.TargetKeyId, [...(byKey.get(a.TargetKeyId) ?? []), a.AliasName]);
      }
      const rows: KeyRow[] = [];
      for (const id of keys.items.slice(0, MAX_KEYS)) {
        const meta = await callOp<{ KeyMetadata?: KeyMeta }>(tid, "kms", "DescribeKey", { KeyId: id }, region)
          .then((r) => r.KeyMetadata)
          .catch(() => undefined);
        rows.push({ id, meta, aliases: (byKey.get(id) ?? []).sort() });
      }
      return { items: rows, truncated: keys.truncated || keys.items.length > MAX_KEYS };
    },
  });
}

// What a key is called on screen: its first alias, else its id.
export const keyName = (row: KeyRow) => row.aliases[0]?.replace(/^alias\//, "") ?? row.id;
