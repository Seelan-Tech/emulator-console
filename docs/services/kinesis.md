# Kinesis

## Streams

**Kinesis** lists the data streams of a target with their **status**, **mode**, number of **shards**, **retention** and **consumers**. A stream that is still being created or changed (`creating`, `updating`) is read again every two seconds until it is `active`.

**Create stream** takes a name (letters, digits, `-`, `_` and `.`, up to 128 characters) and a capacity mode:

- **Provisioned** has the number of **shards** you ask for (1 to 200).
- **On-demand** manages its shards itself, so there is no shard count.

Deleting a stream asks for its name. If the stream has consumers, the dialog says they are deleted with it, and the console sets `EnforceConsumerDeletion` for you.

## A stream

Opening a stream shows its **Overview** (mode, open shards, retention, consumers, encryption, creation time and ARN) and three tabs: **Records**, **Shards** and **Settings**. While the emulator has the stream `updating` (after a change of shard count, encryption or mode) it refuses further changes, so putting records and the settings are disabled with a note until the stream is `active` again.

The ARN has a copy button, and streams are in the [command palette](../command-palette.md) too (**Kinesis stream**).

## Records

**Put records** writes to the stream. Give a **Partition key** (it decides the shard) and the **Data**, as **Text**, **JSON** (checked before it is sent) or **Base64** (for bytes that are not text). A record is at most 1 MiB.

- **Copies** sends the same record many times (1 to 500, at most 5 MiB together) as one `PutRecords` call, to fill a stream for a test. **Number the partition keys** sends them as `key-1`, `key-2` and so on, which spreads them over the shards; without it they all have the same key and land on one shard.
- **Explicit hash key** (optional) picks the shard by a number from 0 to 2¹²⁸ − 1 instead of by the partition key.
- A batch with failed records says how many failed and why.

**Read records** shows what a shard holds. Pick a **Shard**, where to **Start at**, and how many **Records** to read (1 to 1000):

| Start at | Reads |
| --- | --- |
| Oldest record | From the beginning of what is kept |
| Latest | Only records that arrive after you press **Read** (a quiet stream shows none) |
| At or after a sequence number | From that record, or the one after it |
| At a time | From the first record that arrived at or after that time |

Each record shows its sequence number, partition key, arrival time and size, and its data decoded: JSON is indented, text is shown as it is, and bytes that are not text are shown as base64 with a **binary** note. **Show data as: Base64** shows every record as it travelled. Data over 10 000 characters is cut on screen; its **Copy** button copies all of it. **Next** reads on from where the page ended; a shard iterator lasts five minutes, after which the page says to read again.

**Reading does not use the records up.** They stay until the retention ends, so you can read them again from the start. Reading is not recorded as a [fixture](../fixtures.md) step; putting records is (and **Check** warns that a replay sends them again).

## Shards

**Shards** lists every shard with its **state**, the part of the hash key space it covers (as a percentage, so a stream of four shards shows 0% – 25% and so on), its parent, and its first and last sequence number. After the shard count is changed the old shards stay, **closed**, with the shards that replaced them noted as **into …**: a closed shard keeps its records until they expire, and can still be read. Open shards are listed first.

## Settings

| Setting | What it does |
| --- | --- |
| **Retention** | How long records stay readable: 24 to 8760 hours. Raising and lowering are different API calls (`IncreaseStreamRetentionPeriod`, `DecreaseStreamRetentionPeriod`); the console picks the right one. |
| **Shard-level metrics** | The CloudWatch metrics published per shard (`IncomingBytes`, `IncomingRecords`, `OutgoingBytes`, `OutgoingRecords`, the two throughput-exceeded metrics and `IteratorAgeMilliseconds`). **Save metrics** turns on and off only the ones that changed. |
| **Encryption** | **Turn on** encrypts the stream with a KMS key, chosen from `alias/aws/kinesis` and the aliases on the [KMS](other-services.md) side of the target; **Turn off** removes it. |
| **Tags** | Add and remove tags. A key that exists has to be removed before its value is changed. |

## Not yet

Consumers and changing the shard count or mode from the screen are coming. Until then they are in the [operation runner](other-services.md).
