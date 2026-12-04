import { KinesisStreamView } from "@/features/kinesis/stream-view";

export default async function KinesisStreamPage({ params }: { params: Promise<{ stream: string }> }) {
  const { stream } = await params;
  return <KinesisStreamView stream={decodeURIComponent(stream)} />;
}
