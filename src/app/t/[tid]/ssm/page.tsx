import { ParametersList } from "@/features/ssm/parameters";

export const metadata = { title: "Parameter Store" };

// The folder being browsed travels as a query parameter: it contains slashes.
export default async function SsmPage({ searchParams }: { searchParams: Promise<{ path?: string }> }) {
  const { path } = await searchParams;
  return <ParametersList path={path} />;
}
