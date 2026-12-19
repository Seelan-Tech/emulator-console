import { redirect } from "next/navigation";

import { KeyView } from "@/features/kms/key-view";

// The key travels as a query parameter, like every other detail page: it may be an alias, which contains "/".
export default async function KmsDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ tid: string }>;
  searchParams: Promise<{ id?: string }>;
}) {
  const { tid } = await params;
  const { id } = await searchParams;
  if (!id) redirect(`/t/${tid}/kms`);
  return <KeyView id={id} />;
}
