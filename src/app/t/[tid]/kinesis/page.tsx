import { KinesisStreams } from "@/features/kinesis/streams";

export const metadata = { title: "Kinesis" };

export default function KinesisPage() {
  return <KinesisStreams />;
}
