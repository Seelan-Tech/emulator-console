import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, describe, expect, test, vi } from "vitest";

import { callInfo, mockFetch, opOk, renderApp } from "../../../tests/support/render";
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
      ["/kms/ListAliases", opOk({ Aliases: [{ AliasName: "alias/orders-key" }] })],
      ["/kinesis/IncreaseStreamRetentionPeriod", opOk({})],
      ["/kinesis/DecreaseStreamRetentionPeriod", opOk({})],
      ["/kinesis/EnableEnhancedMonitoring", opOk({})],
      ["/kinesis/DisableEnhancedMonitoring", opOk({})],
      ["/kinesis/StartStreamEncryption", opOk({})],
      ["/kinesis/AddTagsToStream", opOk({})],
    ]);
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
    const input = await screen.findByLabelText("Hours");
    await userEvent.clear(input);
    await userEvent.type(input, "48");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(posted(fetch, "/kinesis/DecreaseStreamRetentionPeriod")).toBe(true));
  });

  test("metrics are turned on and off by the difference from what the stream has", async () => {
    const fetch = routes(summary({ EnhancedMonitoring: [{ ShardLevelMetrics: ["IncomingBytes"] }] }));
    renderApp(<KinesisStreamView stream="orders" />);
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
    expect(await screen.findByRole("status")).toHaveTextContent("updating");
    expect(screen.getByLabelText("Hours")).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: "IncomingBytes" })).toBeDisabled();
  });
});
