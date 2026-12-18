import { IamHome } from "@/features/iam/iam";

export const metadata = { title: "IAM" };

export default async function IamPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams;
  return <IamHome tab={tab} />;
}
