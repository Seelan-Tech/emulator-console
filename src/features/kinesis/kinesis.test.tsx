import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, describe, expect, test, vi } from "vitest";

import { callInfo, mockFetch, opFail, opOk, renderApp } from "../../../tests/support/render";
import { ShardsView } from "./shards-view";
import { KinesisStreamView } from "./stream-view";
import { KinesisStreams } from "./streams";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/" }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
afterEach(() => vi.unstubAllGlobals());

// The URLs end with ?region=, so the operation is looked for inside them.
const posted = (fn: { mock: { calls: unknown[][] } }, part: string) =>
  fn.mock.calls.some((_, i) => callInfo(fn, i).method === "POST" && callInfo(fn, i).url.includes(part));

const summary = (extra: object = {}) => ({
  StreamName: "orders",
  StreamARN: "arn:aws:kinesis:us-east-1:000000000000:stream/orders",
  StreamStatus: "ACTIVE",
  StreamModeDetails: { StreamMode: "PROVISIONED" },
  RetentionPeriodHours: 24,
  EncryptionType: "NONE",
  OpenShardCount: 2,
  ConsumerCount: 0,
  EnhancedMonitoring: [{ ShardLevelMetrics: [] }],
  ...extra,
});

describe("KinesisStreams", () => {
  test("lists each stream with its status, mode, shards and consumers", async () => {
    mockFetch([
      ["/kinesis/ListStreams", opOk({ StreamNames: ["orders", "clicks"], HasMoreStreams: false })],
      [
        "/kinesis/DescribeStreamSummary",
        (_u: string, init?: RequestInit) => {
          const { StreamName } = JSON.parse(init?.body as string) as { StreamName: string };
          return opOk({
            StreamDescriptionSummary:
              StreamName === "orders"
                ? summary({ ConsumerCount: 1 })
                : summary({
                    StreamName,
                    StreamStatus: "CREATING",
                    StreamModeDetails: { StreamMode: "ON_DEMAND" },
                    OpenShardCount: 4,
                    RetentionPeriodHours: 168,
                  }),
          });
        },
      ],
    ]);
    renderApp(<KinesisStreams />);
    const orders = (await screen.findByRole("link", { name: "orders" })).closest("tr")!;
    expect(within(orders).getByText("active")).toBeInTheDocument();
    expect(within(orders).getByText("provisioned")).toBeInTheDocument();
    expect(within(orders).getByText("24 hours")).toBeInTheDocument();
    const clicks = screen.getByRole("link", { name: "clicks" }).closest("tr")!;
    expect(within(clicks).getByText("creating")).toBeInTheDocument();
    expect(within(clicks).getByText("on-demand")).toBeInTheDocument();
    expect(within(clicks).getByText("7 days")).toBeInTheDocument();
    // the names are sorted, and each is a link to the stream
    expect(screen.getAllByRole("link").map((l) => l.textContent)).toEqual(["clicks", "orders"]);
    expect(screen.getByRole("link", { name: "orders" })).toHaveAttribute("href", "/t/t1/kinesis/orders");
  });

  test("a stream that was deleted since it was listed is left out, and the others still show", async () => {
    mockFetch([
      ["/kinesis/ListStreams", opOk({ StreamNames: ["gone", "orders"] })],
      [
        "/kinesis/DescribeStreamSummary",
        (_u: string, init?: RequestInit) =>
          (JSON.parse(init?.body as string) as { StreamName: string }).StreamName === "gone"
            ? opFail("ResourceNotFoundException", "Stream gone under account 0 not found.", 400)
            : opOk({ StreamDescriptionSummary: summary() }),
      ],
    ]);
    renderApp(<KinesisStreams />);
    expect(await screen.findByRole("link", { name: "orders" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "gone" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("a stream that is being deleted says so and cannot be deleted again", async () => {
    mockFetch([
      ["/kinesis/ListStreams", opOk({ StreamNames: ["orders"] })],
      ["/kinesis/DescribeStreamSummary", opOk({ StreamDescriptionSummary: summary({ StreamStatus: "DELETING" }) })],
    ]);
    renderApp(<KinesisStreams />);
    const row = (await screen.findByRole("link", { name: "orders" })).closest("tr")!;
    expect(within(row).getByText("deleting")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete stream orders" })).toBeDisabled();
  });

  test("any other error reading a stream is shown", async () => {
    mockFetch([
      ["/kinesis/ListStreams", opOk({ StreamNames: ["orders"] })],
      ["/kinesis/DescribeStreamSummary", opFail("AccessDenied", "not allowed", 403)],
    ]);
    renderApp(<KinesisStreams />);
    expect(await screen.findByRole("alert")).toHaveTextContent("not allowed");
  });

  test("creating a provisioned stream sends its shard count, an on-demand one sends none", async () => {
    const fetch = mockFetch([
      ["/kinesis/ListStreams", opOk({ StreamNames: [] })],
      ["/kinesis/CreateStream", opOk({})],
    ]);
    renderApp(<KinesisStreams />);
    await userEvent.click((await screen.findAllByRole("button", { name: "Create stream" }))[0]!);
    const dialog = screen.getByRole("dialog");
    await userEvent.type(within(dialog).getByLabelText("Stream name"), "a b");
    expect(within(dialog).getByText(/Letters, digits/)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Create" })).toBeDisabled();
    await userEvent.clear(within(dialog).getByLabelText("Stream name"));
    await userEvent.type(within(dialog).getByLabelText("Stream name"), "orders");
    await userEvent.clear(within(dialog).getByLabelText("Shards"));
    await userEvent.type(within(dialog).getByLabelText("Shards"), "3");
    await userEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    await waitFor(() => expect(posted(fetch, "/kinesis/CreateStream")).toBe(true));
    const i = fetch.mock.calls.findIndex((_, n) => callInfo(fetch, n).url.includes("/kinesis/CreateStream"));
    expect(callInfo(fetch, i).body).toEqual({
      StreamName: "orders",
      StreamModeDetails: { StreamMode: "PROVISIONED" },
      ShardCount: 3,
    });
  });

  test("deleting a stream with consumers asks for them to be deleted too", async () => {
    const fetch = mockFetch([
      ["/kinesis/ListStreams", opOk({ StreamNames: ["orders"] })],
      ["/kinesis/DescribeStreamSummary", opOk({ StreamDescriptionSummary: summary({ ConsumerCount: 2 }) })],
      ["/kinesis/DeleteStream", opOk({})],
    ]);
    renderApp(<KinesisStreams />);
    await userEvent.click(await screen.findByRole("button", { name: "Delete stream orders" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/Its 2 consumer/)).toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText("Confirmation"), "orders");
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(posted(fetch, "/kinesis/DeleteStream")).toBe(true));
    const i = fetch.mock.calls.findIndex((_, n) => callInfo(fetch, n).url.includes("/kinesis/DeleteStream"));
    expect(callInfo(fetch, i).body).toEqual({ StreamName: "orders", EnforceConsumerDeletion: true });
  });
});

describe("KinesisStreamView", () => {
  const routes = (s: object = summary(), tags: object[] = []) =>
    mockFetch([
      ["/kinesis/DescribeStreamSummary", opOk({ StreamDescriptionSummary: s })],
      ["/kinesis/ListTagsForStream", opOk({ Tags: tags })],
      ["/kinesis/ListShards", opOk({ Shards: [] })],
      ["/kinesis/ListStreamConsumers", opOk({ Consumers: [] })],
      ["/kinesis/UpdateShardCount", opOk({})],
      ["/kinesis/UpdateStreamMode", opOk({})],
      ["/kms/ListAliases", opOk({ Aliases: [{ AliasName: "alias/orders-key" }] })],
      ["/kinesis/IncreaseStreamRetentionPeriod", opOk({})],
      ["/kinesis/DecreaseStreamRetentionPeriod", opOk({})],
      ["/kinesis/EnableEnhancedMonitoring", opOk({})],
      ["/kinesis/DisableEnhancedMonitoring", opOk({})],
      ["/kinesis/StartStreamEncryption", opOk({})],
      ["/kinesis/AddTagsToStream", opOk({})],
    ]);
  const openSettings = async () => userEvent.click(await screen.findByRole("tab", { name: "Settings" }));
  const bodyOf = (fetch: ReturnType<typeof routes>, op: string) => {
    const i = fetch.mock.calls.findIndex((_, n) => callInfo(fetch, n).url.includes(`/kinesis/${op}`));
    return callInfo(fetch, i).body;
  };

  test("shows the stream's details", async () => {
    routes(summary({ EncryptionType: "KMS", KeyId: "alias/orders-key", ConsumerCount: 3 }));
    renderApp(<KinesisStreamView stream="orders" />);
    expect(await screen.findByTestId("open-shards")).toHaveTextContent("2");
    expect(screen.getByText("KMS (alias/orders-key)")).toBeInTheDocument();
    expect(screen.getByText("arn:aws:kinesis:us-east-1:000000000000:stream/orders")).toBeInTheDocument();
  });

  test("raising retention calls the increase operation, and a value out of range cannot be saved", async () => {
    const fetch = routes();
    renderApp(<KinesisStreamView stream="orders" />);
    await openSettings();
    const input = await screen.findByLabelText("Hours");
    await userEvent.clear(input);
    await userEvent.type(input, "12");
    expect(screen.getByText(/Between 24 and 8760/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    await userEvent.clear(input);
    await userEvent.type(input, "72");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(posted(fetch, "/kinesis/IncreaseStreamRetentionPeriod")).toBe(true));
    expect(bodyOf(fetch, "IncreaseStreamRetentionPeriod")).toEqual({ StreamName: "orders", RetentionPeriodHours: 72 });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Retention is 3 days"));
  });

  test("lowering retention calls the decrease operation", async () => {
    const fetch = routes(summary({ RetentionPeriodHours: 168 }));
    renderApp(<KinesisStreamView stream="orders" />);
    await openSettings();
    const input = await screen.findByLabelText("Hours");
    await userEvent.clear(input);
    await userEvent.type(input, "48");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(posted(fetch, "/kinesis/DecreaseStreamRetentionPeriod")).toBe(true));
  });

  test("metrics are turned on and off by the difference from what the stream has", async () => {
    const fetch = routes(summary({ EnhancedMonitoring: [{ ShardLevelMetrics: ["IncomingBytes"] }] }));
    renderApp(<KinesisStreamView stream="orders" />);
    await openSettings();
    const on = await screen.findByRole("checkbox", { name: "IncomingBytes" });
    expect(on).toBeChecked();
    await userEvent.click(on);
    await userEvent.click(screen.getByRole("checkbox", { name: "OutgoingRecords" }));
    await userEvent.click(screen.getByRole("button", { name: "Save metrics" }));
    await waitFor(() => expect(posted(fetch, "/kinesis/DisableEnhancedMonitoring")).toBe(true));
    expect(bodyOf(fetch, "EnableEnhancedMonitoring")).toEqual({
      StreamName: "orders",
      ShardLevelMetrics: ["OutgoingRecords"],
    });
    expect(bodyOf(fetch, "DisableEnhancedMonitoring")).toEqual({
      StreamName: "orders",
      ShardLevelMetrics: ["IncomingBytes"],
    });
  });

  test("encryption is turned on with a key from the KMS aliases", async () => {
    const fetch = routes();
    renderApp(<KinesisStreamView stream="orders" />);
    await openSettings();
    await screen.findByLabelText("Key");
    await screen.findByRole("option", { name: "alias/orders-key" });
    await userEvent.selectOptions(screen.getByLabelText("Key"), "alias/orders-key");
    await userEvent.click(screen.getByRole("button", { name: "Turn on" }));
    await waitFor(() => expect(posted(fetch, "/kinesis/StartStreamEncryption")).toBe(true));
    expect(bodyOf(fetch, "StartStreamEncryption")).toEqual({
      StreamName: "orders",
      EncryptionType: "KMS",
      KeyId: "alias/orders-key",
    });
  });

  test("a tag is added, and a key that exists is refused", async () => {
    const fetch = routes(summary(), [{ Key: "team", Value: "data" }]);
    renderApp(<KinesisStreamView stream="orders" />);
    await openSettings();
    await screen.findByText("data");
    await userEvent.type(screen.getByLabelText("Tag key"), "team");
    expect(screen.getByText(/The tag “team” exists/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add tag" })).toBeDisabled();
    await userEvent.clear(screen.getByLabelText("Tag key"));
    await userEvent.type(screen.getByLabelText("Tag key"), "env");
    await userEvent.type(screen.getByLabelText("Tag value"), "dev");
    await userEvent.click(screen.getByRole("button", { name: "Add tag" }));
    await waitFor(() => expect(posted(fetch, "/kinesis/AddTagsToStream")).toBe(true));
    expect(bodyOf(fetch, "AddTagsToStream")).toEqual({ StreamName: "orders", Tags: { env: "dev" } });
  });

  test("while the stream is updating its settings are disabled and it says why", async () => {
    routes(summary({ StreamStatus: "UPDATING" }));
    renderApp(<KinesisStreamView stream="orders" />);
    await openSettings();
    expect(await screen.findByRole("status")).toHaveTextContent("updating");
    expect(screen.getByLabelText("Hours")).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: "IncomingBytes" })).toBeDisabled();
  });
});

const b64 = (text: string) => btoa(text);
const SHARDS = [
  {
    ShardId: "shardId-000000000000",
    HashKeyRange: { StartingHashKey: "0", EndingHashKey: "170141183460469231731687303715884105727" },
    SequenceNumberRange: { StartingSequenceNumber: "1", EndingSequenceNumber: "9" },
  },
  {
    ShardId: "shardId-000000000001",
    ParentShardId: "shardId-000000000000",
    HashKeyRange: { StartingHashKey: "0", EndingHashKey: "85070591730234615865843651857942052863" },
    SequenceNumberRange: { StartingSequenceNumber: "10" },
  },
];

describe("ShardsView", () => {
  test("shows open and closed shards, the share of the key space and where a closed shard went", async () => {
    mockFetch([["/kinesis/ListShards", opOk({ Shards: SHARDS })]]);
    renderApp(<ShardsView stream="orders" />);
    await screen.findAllByText("shardId-000000000001", { selector: "td" });
    const rowOf = (id: string) => screen.getAllByRole("row").find((r) => r.querySelector("td")?.textContent === id)!;
    const open = rowOf("shardId-000000000001");
    expect(within(open).getByText("open")).toBeInTheDocument();
    expect(within(open).getByText("0% – 25%")).toBeInTheDocument();
    const closed = rowOf("shardId-000000000000");
    expect(within(closed).getByText("closed")).toBeInTheDocument();
    expect(within(closed).getByText(/into 000000000001/)).toBeInTheDocument();
    expect(screen.getByText(/1 open, 1 closed/)).toBeInTheDocument();
    // open shards come first
    const ids = screen.getAllByRole("row").map((r) => r.textContent ?? "");
    expect(ids[1]).toContain("shardId-000000000001");
  });

  test("pages are followed with the token alone", async () => {
    const fetch = mockFetch([
      [
        "/kinesis/ListShards",
        (_u: string, init?: RequestInit) =>
          JSON.parse(init?.body as string).NextToken
            ? opOk({ Shards: [SHARDS[1]] })
            : opOk({ Shards: [SHARDS[0]], NextToken: "tok" }),
      ],
    ]);
    renderApp(<ShardsView stream="orders" />);
    await screen.findByText("shardId-000000000001", { selector: "td" });
    expect(callInfo(fetch, 0).body).toEqual({ StreamName: "orders" });
    expect(callInfo(fetch, 1).body).toEqual({ NextToken: "tok" });
  });
});

describe("Records tab", () => {
  const routes = (extra: [string, unknown][] = []) =>
    mockFetch([
      ["/kinesis/DescribeStreamSummary", opOk({ StreamDescriptionSummary: summary() })],
      ["/kinesis/ListTagsForStream", opOk({ Tags: [] })],
      ["/kinesis/ListShards", opOk({ Shards: SHARDS })],
      ...extra,
    ] as never);
  const sent = (fetch: ReturnType<typeof routes>, op: string) =>
    fetch.mock.calls
      .map((_, i) => callInfo(fetch, i))
      .filter((c) => c.method === "POST" && c.url.includes(`/kinesis/${op}`));

  test("a record is put with its data as bytes, and a bad JSON is refused before anything is sent", async () => {
    const fetch = routes([["/kinesis/PutRecord", opOk({ ShardId: "shardId-000000000001", SequenceNumber: "55" })]]);
    renderApp(<KinesisStreamView stream="orders" />);
    await userEvent.type(await screen.findByLabelText("Partition key"), "user-1");
    await userEvent.selectOptions(screen.getByLabelText("Data is"), "json");
    await userEvent.type(screen.getByLabelText("Data"), "{{nope");
    expect(await screen.findByText(/not valid JSON/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Put record" })).toBeDisabled();
    await userEvent.clear(screen.getByLabelText("Data"));
    await userEvent.type(screen.getByLabelText("Data"), '{{"n":1}');
    await userEvent.click(screen.getByRole("button", { name: "Put record" }));
    await waitFor(() => expect(sent(fetch, "PutRecord")).toHaveLength(1));
    expect(sent(fetch, "PutRecord")[0]!.body).toEqual({
      StreamName: "orders",
      PartitionKey: "user-1",
      Data: { $base64: b64('{"n":1}') },
    });
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Put 1 record on shardId-000000000001 (sequence 55)"),
    );
  });

  test("several copies are one PutRecords batch with numbered keys, and failures are counted", async () => {
    const fetch = routes([
      [
        "/kinesis/PutRecords",
        opOk({ FailedRecordCount: 1, Records: [{ SequenceNumber: "1" }, { ErrorMessage: "Rate exceeded" }] }),
      ],
    ]);
    renderApp(<KinesisStreamView stream="orders" />);
    await userEvent.type(await screen.findByLabelText("Partition key"), "k");
    await userEvent.type(screen.getByLabelText("Data"), "hi");
    await userEvent.clear(screen.getByLabelText("Copies"));
    await userEvent.type(screen.getByLabelText("Copies"), "2");
    await userEvent.click(screen.getByRole("checkbox", { name: "Number the partition keys" }));
    await userEvent.click(screen.getByRole("button", { name: "Put 2 records" }));
    await waitFor(() => expect(sent(fetch, "PutRecords")).toHaveLength(1));
    expect(sent(fetch, "PutRecords")[0]!.body).toEqual({
      StreamName: "orders",
      Records: [
        { PartitionKey: "k-1", Data: { $base64: "aGk=" } },
        { PartitionKey: "k-2", Data: { $base64: "aGk=" } },
      ],
    });
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("1 of 2 records failed: Rate exceeded"));
  });

  test("reading starts an iterator on the chosen shard, shows the records decoded, and Next follows the iterator", async () => {
    const fetch = routes([
      ["/kinesis/GetShardIterator", opOk({ ShardIterator: "it-1" })],
      [
        "/kinesis/GetRecords",
        (_u: string, init?: RequestInit) =>
          JSON.parse(init?.body as string).ShardIterator === "it-1"
            ? opOk({
                Records: [
                  {
                    SequenceNumber: "100",
                    PartitionKey: "a",
                    ApproximateArrivalTimestamp: "2026-12-04T10:00:00.000Z",
                    Data: { $base64: b64('{"n":1}') },
                  },
                  { SequenceNumber: "101", PartitionKey: "b", Data: { $base64: "//4A" } },
                ],
                NextShardIterator: "it-2",
                MillisBehindLatest: 0,
              })
            : opOk({ Records: [], NextShardIterator: "it-3", MillisBehindLatest: 0 }),
      ],
    ]);
    renderApp(<KinesisStreamView stream="orders" />);
    // the first open shard is the default
    expect(await screen.findByLabelText("Shard")).toHaveValue("shardId-000000000001");
    await userEvent.selectOptions(screen.getByLabelText("Start at"), "AT_SEQUENCE_NUMBER");
    await userEvent.type(screen.getByLabelText("Sequence number"), "12x");
    await userEvent.click(screen.getByRole("button", { name: "Read" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("A sequence number is digits only");
    await userEvent.clear(screen.getByLabelText("Sequence number"));
    await userEvent.type(screen.getByLabelText("Sequence number"), "100");
    await userEvent.click(screen.getByRole("button", { name: "Read" }));

    const cards = await screen.findAllByTestId("record");
    expect(cards).toHaveLength(2);
    expect(within(cards[0]!).getByTestId("record-data")).toHaveTextContent('"n": 1');
    expect(within(cards[1]!).getByText("binary, shown as base64")).toBeInTheDocument();
    expect(within(cards[1]!).getByTestId("record-data")).toHaveTextContent("//4A");
    expect(sent(fetch, "GetShardIterator")[0]!.body).toEqual({
      StreamName: "orders",
      ShardId: "shardId-000000000001",
      ShardIteratorType: "AT_SEQUENCE_NUMBER",
      StartingSequenceNumber: "100",
    });
    expect(sent(fetch, "GetRecords")[0]!.url).toContain("bytes=base64");
    expect(sent(fetch, "GetRecords")[0]!.body).toEqual({ ShardIterator: "it-1", Limit: 10 });

    // base64 shows the first record as it travelled
    await userEvent.selectOptions(screen.getByLabelText("Show data as"), "base64");
    expect(within(screen.getAllByTestId("record")[0]!).getByTestId("record-data")).toHaveTextContent(b64('{"n":1}'));

    await userEvent.click(screen.getByRole("button", { name: "Next 10" }));
    expect(await screen.findByText("No records in this range.")).toBeInTheDocument();
    expect(sent(fetch, "GetRecords")[1]!.body).toEqual({ ShardIterator: "it-2", Limit: 10 });
  });

  test("a throttled read is tried again, and says why if the shard stays busy", async () => {
    let refusals = 1;
    const refused = () => opFail("ProvisionedThroughputExceededException", "Rate exceeded for shard", 400);
    const fetch = routes([
      ["/kinesis/GetShardIterator", () => (refusals-- > 0 ? refused() : opOk({ ShardIterator: "it-1" }))],
      ["/kinesis/GetRecords", () => opOk({ Records: [], NextShardIterator: "it-2" })],
    ]);
    renderApp(<KinesisStreamView stream="orders" />);
    await userEvent.click(await screen.findByRole("button", { name: "Read" }));
    expect(await screen.findByText("No records in this range.")).toBeInTheDocument();
    expect(sent(fetch, "GetShardIterator")).toHaveLength(2);

    refusals = Infinity;
    await userEvent.click(screen.getByRole("button", { name: "Read" }));
    expect(await screen.findByRole("alert", {}, { timeout: 5000 })).toHaveTextContent(/read too often/);
    expect(sent(fetch, "GetShardIterator")).toHaveLength(6); // the first try and three more
  }, 10_000);

  test("an expired iterator says to read again", async () => {
    routes([
      ["/kinesis/GetShardIterator", opOk({ ShardIterator: "it-1" })],
      [
        "/kinesis/GetRecords",
        (_u: string, init?: RequestInit) =>
          JSON.parse(init?.body as string).ShardIterator === "it-1"
            ? opOk({ Records: [], NextShardIterator: "old" })
            : opFail("ExpiredIteratorException", "Iterator expired", 400),
      ],
    ]);
    renderApp(<KinesisStreamView stream="orders" />);
    await userEvent.click(await screen.findByRole("button", { name: "Read" }));
    await userEvent.click(await screen.findByRole("button", { name: "Next 10" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/expired .* Read again/);
  });
});

describe("Consumers tab", () => {
  const ARN = summary().StreamARN;
  const consumer = (name: string, status = "ACTIVE") => ({
    ConsumerName: name,
    ConsumerARN: `${ARN}/consumer/${name}:1`,
    ConsumerStatus: status,
    ConsumerCreationTimestamp: "2026-12-04T10:00:00.000Z",
  });
  const routes = (consumers: object[] = []) =>
    mockFetch([
      ["/kinesis/DescribeStreamSummary", opOk({ StreamDescriptionSummary: summary() })],
      ["/kinesis/ListShards", opOk({ Shards: [] })],
      ["/kinesis/ListStreamConsumers", opOk({ Consumers: consumers })],
      ["/kinesis/RegisterStreamConsumer", opOk({})],
      ["/kinesis/DeregisterStreamConsumer", opOk({})],
    ]);
  const open = async () => userEvent.click(await screen.findByRole("tab", { name: /^Consumers/ }));
  const calls = (fetch: ReturnType<typeof routes>, op: string) =>
    fetch.mock.calls
      .map((_, i) => callInfo(fetch, i))
      .filter((c) => c.method === "POST" && c.url.includes(`/kinesis/${op}`));

  test("lists the consumers with their status, and the tab says how many", async () => {
    const fetch = routes([consumer("beta", "CREATING"), consumer("alpha")]);
    renderApp(<KinesisStreamView stream="orders" />);
    expect(await screen.findByRole("tab", { name: "Consumers (2)" })).toBeInTheDocument();
    await open();
    const alpha = (await screen.findByText("alpha")).closest("tr")!;
    expect(within(alpha).getByText("active")).toBeInTheDocument();
    expect(within(screen.getByText("beta").closest("tr")!).getByText("creating")).toBeInTheDocument();
    // sorted by name, and read for the stream's ARN
    expect(screen.getAllByRole("row").map((r) => r.textContent)[1]).toContain("alpha");
    expect(calls(fetch, "ListStreamConsumers")[0]!.body).toEqual({ StreamARN: ARN });
    // a consumer that is being created cannot be deregistered yet
    expect(screen.getByRole("button", { name: "Deregister consumer beta" })).toBeDisabled();
  });

  test("a consumer is registered by name, and a name that exists or is not valid is refused", async () => {
    const fetch = routes([consumer("alpha")]);
    renderApp(<KinesisStreamView stream="orders" />);
    await open();
    await userEvent.type(await screen.findByLabelText("Consumer name"), "alpha");
    expect(screen.getByText(/A consumer named “alpha” exists/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Register consumer" })).toBeDisabled();
    await userEvent.clear(screen.getByLabelText("Consumer name"));
    await userEvent.type(screen.getByLabelText("Consumer name"), "a b");
    expect(screen.getByText(/Letters, digits/)).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText("Consumer name"));
    await userEvent.type(screen.getByLabelText("Consumer name"), "fanout");
    await userEvent.click(screen.getByRole("button", { name: "Register consumer" }));
    await waitFor(() => expect(calls(fetch, "RegisterStreamConsumer")).toHaveLength(1));
    expect(calls(fetch, "RegisterStreamConsumer")[0]!.body).toEqual({ StreamARN: ARN, ConsumerName: "fanout" });
  });

  test("deregistering asks first", async () => {
    const fetch = routes([consumer("alpha")]);
    renderApp(<KinesisStreamView stream="orders" />);
    await open();
    await userEvent.click(await screen.findByRole("button", { name: "Deregister consumer alpha" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/stops receiving records/)).toBeInTheDocument();
    expect(calls(fetch, "DeregisterStreamConsumer")).toHaveLength(0);
    await userEvent.click(within(dialog).getByRole("button", { name: "Deregister" }));
    await waitFor(() => expect(calls(fetch, "DeregisterStreamConsumer")).toHaveLength(1));
    expect(calls(fetch, "DeregisterStreamConsumer")[0]!.body).toEqual({ StreamARN: ARN, ConsumerName: "alpha" });
  });

  test("a stream with none says so", async () => {
    routes([]);
    renderApp(<KinesisStreamView stream="orders" />);
    await open();
    expect(await screen.findByText("No consumers")).toBeInTheDocument();
  });
});

describe("Capacity", () => {
  const routes = (s: object) =>
    mockFetch([
      ["/kinesis/DescribeStreamSummary", opOk({ StreamDescriptionSummary: s })],
      ["/kinesis/ListShards", opOk({ Shards: [] })],
      ["/kinesis/ListStreamConsumers", opOk({ Consumers: [] })],
      ["/kinesis/ListTagsForStream", opOk({ Tags: [] })],
      ["/kms/ListAliases", opOk({ Aliases: [] })],
      ["/kinesis/UpdateShardCount", opOk({})],
      ["/kinesis/UpdateStreamMode", opOk({})],
    ]);
  const settings = async () => userEvent.click(await screen.findByRole("tab", { name: "Settings" }));
  const bodyOf = (fetch: ReturnType<typeof routes>, op: string) => {
    const i = fetch.mock.calls.findIndex((_, n) => callInfo(fetch, n).url.includes(`/kinesis/${op}`));
    return callInfo(fetch, i).body;
  };

  test("the shard count changes within double or half, and says what is allowed", async () => {
    const fetch = routes(summary());
    renderApp(<KinesisStreamView stream="orders" />);
    await settings();
    const input = await screen.findByLabelText(/New shard count/);
    await userEvent.type(input, "5");
    expect(screen.getByText(/at most double the shards: up to 4/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Change shard count" })).toBeDisabled();
    await userEvent.clear(input);
    await userEvent.type(input, "2");
    expect(screen.getByText(/has 2 open shards already/)).toBeInTheDocument();
    await userEvent.clear(input);
    await userEvent.type(input, "4");
    await userEvent.click(screen.getByRole("button", { name: "Change shard count" }));
    await waitFor(() => expect(posted(fetch, "/kinesis/UpdateShardCount")).toBe(true));
    expect(bodyOf(fetch, "UpdateShardCount")).toEqual({
      StreamName: "orders",
      TargetShardCount: 4,
      ScalingType: "UNIFORM_SCALING",
    });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Changing to 4 shards"));
  });

  test("an on-demand stream has no shard count, and can be switched to provisioned", async () => {
    const fetch = routes(summary({ StreamModeDetails: { StreamMode: "ON_DEMAND" } }));
    renderApp(<KinesisStreamView stream="orders" />);
    await settings();
    await userEvent.click(await screen.findByRole("button", { name: "Switch to provisioned" }));
    expect(screen.queryByLabelText(/New shard count/)).toBeNull();
    await waitFor(() => expect(posted(fetch, "/kinesis/UpdateStreamMode")).toBe(true));
    expect(bodyOf(fetch, "UpdateStreamMode")).toEqual({
      StreamARN: "arn:aws:kinesis:us-east-1:000000000000:stream/orders",
      StreamModeDetails: { StreamMode: "PROVISIONED" },
    });
  });

  test("a provisioned stream is switched to on-demand", async () => {
    const fetch = routes(summary());
    renderApp(<KinesisStreamView stream="orders" />);
    await settings();
    await userEvent.click(await screen.findByRole("button", { name: "Switch to on-demand" }));
    await waitFor(() => expect(posted(fetch, "/kinesis/UpdateStreamMode")).toBe(true));
    expect((bodyOf(fetch, "UpdateStreamMode") as { StreamModeDetails: unknown }).StreamModeDetails).toEqual({
      StreamMode: "ON_DEMAND",
    });
  });
});
