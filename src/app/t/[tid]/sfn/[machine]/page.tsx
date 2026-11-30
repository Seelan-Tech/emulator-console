import { StateMachineView } from "@/features/sfn/machine-view";

export default async function StateMachinePage({ params }: { params: Promise<{ machine: string }> }) {
  const { machine } = await params;
  return <StateMachineView machine={decodeURIComponent(machine)} />;
}
