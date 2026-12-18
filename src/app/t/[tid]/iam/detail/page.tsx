import { redirect } from "next/navigation";

import { IamDetail } from "@/features/iam/detail";

// The name travels as a query parameter: a policy is named by its ARN, which contains "/".
export default async function IamDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ tid: string }>;
  searchParams: Promise<{ kind?: string; name?: string }>;
}) {
  const { tid } = await params;
  const { kind, name } = await searchParams;
  if (!name) redirect(`/t/${tid}/iam`);
  return <IamDetail kind={kind} name={name} />;
}
