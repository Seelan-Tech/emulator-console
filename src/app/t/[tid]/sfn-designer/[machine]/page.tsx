import { Designer } from "@/features/sfn/designer/designer";

export const metadata = { title: "State machine designer" };

export default async function DesignerPage({ params }: { params: Promise<{ machine: string }> }) {
  const { machine } = await params;
  return <Designer machine={decodeURIComponent(machine)} />;
}
