import { LogGroupsList } from "@/features/logs/logs";

export const metadata = { title: "CloudWatch Logs" };

export default function LogsPage() {
  return <LogGroupsList />;
}
