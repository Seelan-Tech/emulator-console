# Kinesis

## Streams

**Kinesis** lists the data streams of a target with their **status**, **mode**, number of **shards**, **retention** and **consumers**. A stream that is still being created or changed (`creating`, `updating`) is read again every two seconds until it is `active`.

**Create stream** takes a name (letters, digits, `-`, `_` and `.`, up to 128 characters) and a capacity mode:

- **Provisioned** has the number of **shards** you ask for (1 to 200).
- **On-demand** manages its shards itself, so there is no shard count.

Deleting a stream asks for its name. If the stream has consumers, the dialog says they are deleted with it, and the console sets `EnforceConsumerDeletion` for you.

## A stream

Opening a stream shows its **Overview** (mode, open shards, retention, consumers, encryption, creation time and ARN) and its settings.

| Setting | What it does |
| --- | --- |
| **Retention** | How long records stay readable: 24 to 8760 hours. Raising and lowering are different API calls (`IncreaseStreamRetentionPeriod`, `DecreaseStreamRetentionPeriod`); the console picks the right one. |
| **Shard-level metrics** | The CloudWatch metrics published per shard (`IncomingBytes`, `IncomingRecords`, `OutgoingBytes`, `OutgoingRecords`, the two throughput-exceeded metrics and `IteratorAgeMilliseconds`). **Save metrics** turns on and off only the ones that changed. |
| **Encryption** | **Turn on** encrypts the stream with a KMS key, chosen from `alias/aws/kinesis` and the aliases on the [KMS](other-services.md) side of the target; **Turn off** removes it. |
| **Tags** | Add and remove tags. A key that exists has to be removed before its value is changed. |

The emulator makes a stream `updating` for a moment after a change, and refuses another change while it is. The settings are disabled with a note until the stream is `active` again.

The ARN has a copy button, and streams are in the [command palette](../command-palette.md) too (**Kinesis stream**).

## Not yet

Putting and reading records, shards, consumers and changing the shard count are coming. Until then they are in the [operation runner](other-services.md).
