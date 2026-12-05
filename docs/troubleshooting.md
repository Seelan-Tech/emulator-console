# Troubleshooting

## The emulator restarted and my resources are gone

That is how the emulator works: its state is in memory. Record your setup as a [fixture](fixtures.md), set it as the target's baseline, and turn on automatic replay.

## "No space left on device"

Every image rebuild adds Docker build cache. When the Docker disk fills, builds fail and the console's database cannot write. Free space, then restart the console:

```sh
docker image prune -f
docker builder prune -f --keep-storage 1500MB
docker compose restart console
```

## My target says it cannot connect

- **Certificate errors.** The emulator's certificate is only valid for `localhost`. A target that connects to `emulator:9297` must set **Verify TLS as** to `localhost`. Credential-files targets do this for you.
- **403 "Host not allowed" in the browser.** You reached the console through a name other than `localhost`, `127.0.0.1` or `[::1]`. Use one of those, or list the name in `LOCAL_ALLOWED_HOSTS`.
- **"emulator credentials not found".** The emulator has not started yet or the credentials directory is wrong. In Compose, the files live under `~/.aws/emulator/<port>/` on the host.
- **`socket hang up`.** The emulator drops connections under bursts of parallel requests. The console limits itself to four calls at a time per target and retries discovery; if you script against the API, do the same.

## S3: upload fails or a bucket refuses more data

Each bucket is capped at 64 MiB, and a single `PutObject` of roughly 20 MB fails. The console switches to multipart above 8 MB, so a large upload that fails is almost certainly the bucket cap.

## SQS: a queue cannot be recreated right after deleting it

The emulator refuses to recreate a queue with the name of one deleted in the last 60 seconds. Wait a minute or pick a new name.

## DynamoDB: the table will not delete

A table is **CREATING** for a few seconds and cannot be deleted until it is **ACTIVE**. Try again shortly.

## DynamoDB: a filtered query shows an empty page

DynamoDB applies the page size before the filter, so a page can be empty while more matches follow. Press **Next**; the console keeps paging through empty pages for you.

## Lambda: "function is pending"

After a function is created or its code or configuration is updated it stays **Pending** for a few seconds, and invocations fail until it is **Active**.

## Kinesis: a setting is greyed out, or a change is refused

A stream is **updating** for a few seconds after its shard count, mode or encryption changes, and **creating** or **deleting** around those, and the emulator refuses any other change meanwhile with `ResourceInUseException`. The page says so, waits and reads the stream again every two seconds; the controls come back when it is `active`.

## Kinesis: the shard count change is refused

One change can at most double the open shards or halve them (rounded up), as in AWS: from 2 shards you can go to 1, 3 or 4, not 5. Change it again once the stream is `active`.

## Kinesis: a Lambda mapping is refused with "Cannot access stream"

The emulator checks that the function's execution role may read the stream. Give the role `kinesis:GetRecords`, `kinesis:GetShardIterator`, `kinesis:DescribeStream`, `kinesis:DescribeStreamSummary`, `kinesis:ListShards` and `kinesis:ListStreams`, then create the mapping again. [Message flow](message-flow.md) draws it once it exists.

## Kinesis: a record shows as binary

Data that is not valid UTF-8 text is shown as base64 with a **binary** note. If you put JSON and it shows as text, check that it was valid JSON when put: the **Data is** choice only decides how what you type becomes bytes.

## Step Functions: a task fails with "not authorized"

"Not authorized to assume the provided role" means the role's trust policy does not let `states.amazonaws.com` assume it. "No identity-based policy allows" names an action the role's policies lack. The machine's page and the [designer](services/step-functions.md#the-role) say which, and **Create a role** or **Add permissions** fix it for a local emulator (with a broad policy: see [Security](security.md#broad-policies-the-console-can-add)).

## SNS publishes but the queue receives nothing

The queue's policy must allow the topic to send to it. Subscribe with **Allow topic in queue policy** switched on, or add the statement yourself.

## The console refuses to start

The start-up message names the variable. Typical causes: `APP_SECRET` missing (the secret needs at least 32 characters), or an invalid value (a bad `LOG_LEVEL`, for example).

## The emulator version is not shown

The tag appears only for targets that read the emulator's own credential files, and only if the emulator wrote its `version` file. Check, in order:

1. The target uses **emulator files** credentials (static-key targets never show one).
2. The credentials folder is mounted into the console and `ALLOW_LOCAL_CREDENTIAL_FILES` is `true`.
3. `~/.aws/emulator/<port>/version` exists. If not, the emulator was started from an image that predates the feature (or without the entrypoint): rebuild the emulator image and restart it, or write the file yourself, see [Emulator setup](emulator-setup.md#showing-the-version-in-the-console).

## Which version am I running?

The version is shown in the header, next to the name (click it for the **About** dialog). A tagged release shows `v0.3.0`; a build of any other commit shows `0.3.0+abc1234`, and a build that does not know its commit shows `0.3.0 (dev)`, so a build of `main` is never mistaken for a release. **Copy details** in the dialog puts the console version, commit and emulator version on the clipboard, ready to paste into a bug report. `GET /api/health` returns the same `version` and `revision`. To record the commit in a local build: `GIT_SHA=$(git rev-parse HEAD) docker compose up -d --build`.

## Known limitations

- Fixtures replay calls, not state. A step that depends on an id returned by an earlier step needs a [variable](fixtures.md#variables); the recorder adds them for [ids that a later step uses](fixtures.md#ids-between-steps).
- Calls made with the AWS CLI, an SDK or a script are not recorded, only console actions are: see [what a fixture cannot capture](fixtures.md#what-a-fixture-cannot-capture).
- S3 uploads are not recorded. Lambda zips are recorded as base64, which can be large. `DeleteMessage` is not recorded.
- The DynamoDB query builder covers Query and Scan with key conditions and filters. There is no `IN` operator, no projection expression and no parallel scan; use the operation runner.
- Restart detection needs a target that reads the emulator's credential files.

## Still stuck

Check the container logs (`docker compose logs console`), then open an issue with the log lines and what you expected.
