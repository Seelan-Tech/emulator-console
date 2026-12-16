import { redirect } from "next/navigation";

import { LogGroupView } from "@/features/logs/group-view";

// The name travels as a query parameter: log group names contain "/", which dynamic segments mishandle.
export default async function LogGroupPage({
  params,
  searchParams,
}: {
  params: Promise<{ tid: string }>;
  searchParams: Promise<{ name?: string }>;
}) {
  const { tid } = await params;
  const { name } = await searchParams;
  if (!name) redirect(`/t/${tid}/logs`);
  return <LogGroupView name={name} />;
}
