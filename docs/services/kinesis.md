# Kinesis

Since 0.5.0. **Kinesis** has its own screens: data streams, the records on them, their shards and consumers, and their settings.

## Streams

![The Kinesis streams](../images/kinesis-streams.png#gh-light-mode-only)
![The Kinesis streams](../images/kinesis-streams-dark.png#gh-dark-mode-only)

**Kinesis** lists the data streams of a target with their **status**, **mode**, number of **shards**, **retention** and **consumers**. A stream that is still being created or changed (`creating`, `updating`) is read again every two seconds until it is `active`.

**Create stream** takes a name (letters, digits, `-`, `_` and `.`, up to 128 characters) and a capacity mode:

- **Provisioned** has the number of **shards** you ask for (1 to 200).
- **On-demand** manages its shards itself, so there is no shard count.

Deleting a stream asks for its name. If the stream has consumers, the dialog says they are deleted with it, and the console sets `EnforceConsumerDeletion` for you.

## A stream

Opening a stream shows its **Overview** (mode, open shards, retention, consumers, encryption, creation time and ARN) and four tabs: **Records**, **Shards**, **Consumers** and **Settings**. While the emulator has the stream `updating` (after a change of shard count, encryption or mode) it refuses further changes, so putting records and the settings are disabled with a note until the stream is `active` again.

The ARN has a copy button, and streams are in the [command palette](../command-palette.md) too (**Kinesis stream**).

## Records

![Putting and reading Kinesis records](../images/kinesis-records.png#gh-light-mode-only)
![Putting and reading Kinesis records](../images/kinesis-records-dark.png#gh-dark-mode-only)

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

A shard answers only a few reads a second. If something else is reading the same one, such as a function's trigger, a read can be refused: the page tries again by itself, and says so if the shard stays busy.

**Reading does not use the records up.** They stay until the retention ends, so you can read them again from the start. Reading is not recorded as a [fixture](../fixtures.md) step; putting records is (and **Check** warns that a replay sends them again).

## Shards

![The shards of a stream](../images/kinesis-shards.png#gh-light-mode-only)
![The shards of a stream](../images/kinesis-shards-dark.png#gh-dark-mode-only)

**Shards** lists every shard with its **state**, the part of the hash key space it covers (as a percentage, so a stream of four shards shows 0% – 25% and so on), its parent, and its first and last sequence number. After the shard count is changed the old shards stay, **closed**, with the shards that replaced them noted as **into …**: a closed shard keeps its records until they expire, and can still be read. Open shards are listed first.

## Consumers

![The consumers of a stream](../images/kinesis-consumers.png#gh-light-mode-only)
![The consumers of a stream](../images/kinesis-consumers-dark.png#gh-dark-mode-only)

**Consumers** lists the enhanced fan-out consumers of the stream: each reads with its own throughput instead of sharing the read limit of the shards. **Register consumer** takes a name (letters, digits, `-`, `_` and `.`, up to 128 characters); a name that exists is refused. A consumer is `creating` for a moment and `active` after, and the list is read again until it settles. **Deregister** asks first, because anything that reads through the consumer stops receiving records. A Lambda event source mapping can read through a consumer, and [Message flow](../message-flow.md) draws it from the stream.

## Settings

**Capacity** is first.

- **Change shard count** takes the new number of shards (a provisioned stream only) and uses uniform scaling. One change can at most double the open shards or halve them (rounded up), as in AWS, and the form says what is allowed. The old shards close and new ones open, and the stream is `updating` for a few seconds; see [Shards](#shards).
- **Switch to on-demand** or **Switch to provisioned** changes the capacity mode. An on-demand stream has no shard count to set.

The rest of the settings:

| Setting | What it does |
| --- | --- |
| **Retention** | How long records stay readable: 24 to 8760 hours. Raising and lowering are different API calls (`IncreaseStreamRetentionPeriod`, `DecreaseStreamRetentionPeriod`); the console picks the right one. |
| **Shard-level metrics** | The CloudWatch metrics published per shard (`IncomingBytes`, `IncomingRecords`, `OutgoingBytes`, `OutgoingRecords`, the two throughput-exceeded metrics and `IteratorAgeMilliseconds`). **Save metrics** turns on and off only the ones that changed. |
| **Encryption** | **Turn on** encrypts the stream with a KMS key, chosen from `alias/aws/kinesis` and the aliases on the [KMS](other-services.md) side of the target; **Turn off** removes it. |
| **Tags** | Add and remove tags. A key that exists has to be removed before its value is changed. |

## In other places

- [Message flow](../message-flow.md) draws each stream as a box with a line to the functions that read it.
- The [fixture editor](../fixtures.md#adding-an-assertion) has ready-made assertions for a stream: it is active, it has N open shards, it has N consumers.
