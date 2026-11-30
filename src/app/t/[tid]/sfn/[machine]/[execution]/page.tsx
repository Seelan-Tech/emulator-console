import { ExecutionView } from "@/features/sfn/execution-view";

export default async function ExecutionPage({ params }: { params: Promise<{ machine: string; execution: string }> }) {
  const { machine, execution } = await params;
  return <ExecutionView machine={decodeURIComponent(machine)} execution={decodeURIComponent(execution)} />;
}
