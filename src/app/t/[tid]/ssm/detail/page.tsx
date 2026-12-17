import { redirect } from "next/navigation";

import { ParameterView } from "@/features/ssm/parameter-view";

// The name travels as a query parameter: parameter names contain "/", which dynamic segments mishandle.
export default async function ParameterPage({
  params,
  searchParams,
}: {
  params: Promise<{ tid: string }>;
  searchParams: Promise<{ name?: string }>;
}) {
  const { tid } = await params;
  const { name } = await searchParams;
  if (!name) redirect(`/t/${tid}/ssm`);
  return <ParameterView name={name} />;
}
