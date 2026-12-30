# Changelog

All notable changes to this project are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project follows
[Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.6.1] - 2026-12-29

### Changed

- Bumped the AWS Emulator to 1.0.1421 (from 1.0.1348 in 0.6.0). It enforces S3 regions as AWS does (see Fixed).
- Updated Next.js to 15.5.31, a security release (middleware authorization bypass, Server Action and image optimizer denial of service), and the AWS SDK clients to 3.1197.

### Fixed

- S3 calls for a bucket that lives in another region than the selected one (the Region column, opening a bucket, deleting it) now follow the emulator's `PermanentRedirect` to the bucket's region. Emulators from 1.0.1421 refuse them otherwise, as AWS does.

## [0.6.0] - 2026-12-23

### Added

- A **KMS** screen: keys with their alias, state and type, **Create key** (symmetric, RSA, ECC and HMAC), enable and disable, automatic rotation, aliases, key policy, tags, grants and a **Try it** tab to encrypt and decrypt, sign and verify, or generate and check a MAC. Deleting a key schedules it (7 to 30 days), as KMS does, and a key pending deletion can be cancelled. Keys are in the command palette by alias. [Guide](docs/services/kms.md).
- An **IAM** screen: roles, users, groups and policies in one place, with create and delete (a delete empties the entity first, as IAM requires), attached and inline policies, trust policies, role details and tags, group membership, access keys (the secret is shown once), policy versions and **Test access**, which asks the emulator whether a role or user may do an action. They are in the command palette. [Guide](docs/services/iam.md).
- An **SSM Parameter Store** screen: parameters browsed by path as folders, search, create (`String`, `StringList`, `SecureString`), a value that stays hidden until revealed, new versions, history with labels, tags and deletion. Parameters are in the command palette. [Guide](docs/services/parameter-store.md).
- A **CloudWatch Logs** screen: log groups with their retention, the events of a group (filter patterns, a time window, one stream or all, auto-refresh, coloured levels, formatted JSON), streams, **Send events**, tags and deletion. A Lambda function's group links back to the function, and log groups are in the command palette. [Guide](docs/services/cloudwatch-logs.md).

### Changed

- Bumped the AWS Emulator to 1.0.1348 (from 1.0.1111 in 0.5.1).

## [0.5.1] - 2026-12-09

### Changed

- A new logo: a console prompt inside a replay arrow, in the header, the favicon and the README. The README has a new look, with a banner, screenshots and a feature list.
- Bumped the AWS Emulator to 1.0.1111. It now checks a function's role the way AWS does: the role must exist and trust `lambda.amazonaws.com`, and it needs permission to write logs for the function to leave log events.

### Fixed

- The "emulator restarted" banner stayed after you ran the baseline fixture from the Fixtures page. A successful full run of the baseline on that target now clears it, however it was started.
- **Read records** on a Kinesis shard that something else is reading too (a function trigger) could fail with "Rate exceeded for shard": emulator 1.0.1111 limits reads as AWS does. The page now waits and tries again, and explains itself if the shard stays busy.
- **Create function** on a new emulator: the default role `lambda-role` was only a name, so the emulator (1.0.1111 and later) refused the function with "The role defined for the function cannot be assumed by Lambda". The console now creates `lambda-role` with a Lambda trust policy and permission to write logs when the default role is picked and does not exist yet. The step is recorded, so a fixture replays it.

## [0.5.0] - 2026-12-05

### Added

- A guide to **using your own emulator**: running the published console image without the Compose stack, with the emulator's credential files or typed keys.
- **Trace a message** on Message flow: send one real message to a topic, queue, event bus or Kinesis stream and see where it goes. Every place it can reach is marked arrived, taken (a function took it from a queue), waiting, not seen, blocked (a policy, a missing endpoint, a switched-off rule or a disabled mapping: said before looking) or can't tell, with the reason, in a list and on the diagram. Queues are only peeked at (never received for real, deleted or purged, and a queue is peeked at only when it holds more than before, at most three times), functions are judged by their logs, and an event is checked against each rule's pattern with `TestEventPattern`. It shows in the activity log and is never recorded as a fixture step.
- **Kinesis screens**: the streams of a target (status, mode, shards, retention, consumers), **Create stream** (provisioned with a shard count, or on-demand) and delete with a typed confirmation. A stream's page shows its details and changes its retention (raising and lowering are different calls), shard-level metrics, KMS encryption and tags, and waits while the emulator has the stream `updating`. Streams are in the command palette.
- **Kinesis records and shards**: a stream's page has **Records**, **Shards** and **Settings** tabs. **Put records** takes text, JSON (checked) or base64 data, can send many copies in one `PutRecords` call (with numbered partition keys to spread them over the shards) and an explicit hash key. **Read records** starts at the oldest or latest record, a sequence number or a time on a chosen shard, shows each record decoded (JSON indented, binary as base64) or as base64, and **Next** reads on; reading does not use records up. **Shards** lists open and closed shards with their share of the hash key space and where a closed one went. The operation runner API takes `?bytes=base64` to return byte arrays whole.
- **Kinesis consumers, capacity and flow**: a **Consumers** tab registers and deregisters enhanced fan-out consumers, and **Settings** has **Capacity**: change the shard count (within double or half, as AWS allows) and switch between provisioned and on-demand. Message flow draws each Kinesis stream as a box with a line to the functions that read it (also through a consumer), and fixtures have ready-made assertions for a stream (active, N open shards, N consumers).
- **An example fixture**, `examples/fixtures/step-functions-showcase.fixture.json`: a state machine that uses every designer state, logic state and action, with the roles, function, queue, topic, table and child machine it needs, and assertions that check a run. A test keeps the examples valid.
- **State machine designer** (Step Functions): **Open in designer** on a machine, or **Design a state machine** on the list, opens **Design**, **Code** and **Config** views of one machine. Design is a canvas to build on: add Pass, Wait, Succeed and Fail states and Actions (Lambda, SQS, SNS, DynamoDB, EventBridge, Step Functions) by dragging onto the canvas or clicking, with the resource picked from what exists, **Error handling** (Retry and Catch), **Choice** with a rule builder, **Parallel** and **Map** built on canvases of their own under the workflow, **Test** (run one state alone with an input, with the output, the next state and the steps) and **Run** (start the saved machine and watch the path it takes on the canvas), a notice when the machine's role does not allow what an action calls (with **Add permissions**), and change a picked state in a panel with Configuration, Input, Output and Definition tabs; rename and delete join the line up and follow every reference. Code is the definition with a live diagram and the emulator's own diagnostics (with line and state). Config has the execution role (with **Create a role**), logging, tracing, tags, and published versions and aliases. Undo and redo, one **Save** that sends only what changed, and a warning before leaving unsaved work.
- **Step Functions screens**: state machines (create from a template with a role, edit the definition with problems pointed out as you type, delete), and a page per machine with its executions (status, start and finish, refreshed while one runs) and a **Start execution** dialog. A role that Step Functions cannot assume is said on the page and before a start, because a Task state would otherwise fail with "not authorized to assume the provided role"; the dialog can create a role with the right trust policy. Opening an execution shows each state it went through with its duration, input, output and attempts, and a failed one says where and why first, with a plain explanation of a role that cannot be assumed or a policy that does not allow what a task calls; a running execution can be stopped. **Create a role** now also attaches a policy for the tasks (a role with only the trust policy made Lambda and SQS tasks fail). A machine's **Diagram** tab draws its states and transitions (choices, defaults, catchers, parallel branches), and an execution's page draws the path it took. State machines are boxes in Message flow, with a line to what each Task state calls, and a fixture assertion checks an execution's status. A failure caused by a path the input does not have (a Choice on `$.n` started with `{}`) names the state and the path, and Start execution opens with an input that has what the definition's choices read.
- **EventBridge screens**: event buses (create, delete; the default bus stays), the rules on a bus (an event pattern or a schedule, an enabled switch, edit and delete), each rule's targets (queues, functions, topics or any ARN, with an optional fixed input), **Send events** to a bus and a **Test the pattern** tab. Like SNS subscriptions, a target gets a **Delivery** column (**delivers**, **needs permission** with a **Fix** button, **target missing**): the emulator delivers to a queue, function or topic only if its policy allows the rule, and **Allow this rule to deliver** adds that statement when a target is added.
- **Message flow**: a page in each target's sidebar that draws how topics, queues and functions connect. SNS subscriptions show whether they deliver (or need a permission, or point at something missing), queues show their dead-letter queue, Lambda event source mappings show what triggers a function, and EventBridge rules are lines from their bus to their targets, named after the rule, with the same delivery check as the EventBridge screen. Boxes link to the resources, resources with no connection are listed apart, and a table lists the same connections for screen readers. Connected resources are drawn as separate flows, one card each, with the cards that have a problem first and open; a search box and an "only connections with a problem" filter narrow a large target, and the page says what it is reading while it loads.
- **Export and import for fixtures**: **Export** in the fixture editor and **Export all** on the Fixtures page save fixtures as JSON files that can be committed next to the code, and **Import** reads them back. Import shows what will happen first (new, renamed, replaced, skipped, not valid, problems found by **Check**), and a name that exists is saved as `name (2)`, replaces the existing fixture or is skipped. The console asks before it saves a file with values that may be secret (a secret, a secure parameter, function environment variables).
- **Add an assertion…** in the fixture editor: ready-made checks (a queue has N messages, a table has N items, an S3 object exists, a function is `Active`, a topic has N subscriptions, a secret exists) that are appended to the steps with suitable retries. The run results and History show how many checks hold (**2 of 3 assertions held**).
- **Copy as AWS CLI script** exports assertions as shell tests that retry like a replay and stop the script with `check failed: …` when one does not hold.
- **Assertions** in fixtures: a step with `expect` reads something and checks the response (`equals`, `notEquals`, `contains`, `exists`, `length`, `gt`/`gte`/`lt`/`lte`, `matches`), so a replay can confirm the state it built. A check that does not hold fails the step, and `retries` poll for state that arrives later (a function becoming `Active`). `{{variables}}` work in the expected values, **Check** validates the shape, and a failure never quotes the response of Secrets Manager, SSM or KMS.

### Changed

- Bumped the AWS Emulator to 1.0.1046.
- Toast messages (the green, red, amber and blue notices) use darker text in the light theme so they pass the contrast checks.
- The warning badge uses a darker amber (`--warning-text`) so its text passes contrast checks, and every code editor has an accessible name for screen readers.
- Warning messages on the SNS, DynamoDB and operation runner screens, the restart banner and the error page use the darker amber too, and the code editor's dark theme draws JSON keys and other names slightly lighter (4.88:1, was 4.38:1), so every screen passes the contrast checks in both themes. The red status badge (a failed execution) uses a darker red for its text.

### Fixed

- The default button (**Send and trace**, **Create** and the like) is a little darker under the pointer in the light theme, and lighter in the dark one, so its text keeps the contrast it needs while it is hovered (it was 4.44:1 in the light theme, below the 4.5:1 AA asks for).
- A state machine you delete leaves the Step Functions list at once. The emulator lists a deleted machine for a moment, and on a slow machine the list stayed stale until it was reloaded.
- Step Functions `TestState` (from **All operations** or the designer) reaches the emulator: the SDK sent it to a `sync-` prefixed host, which does not exist, and it failed with `ENOTFOUND`.

## [0.4.0] - 2026-11-26

### Added

- The recorder links ids between steps: an id one call returned (an ARN, a queue URL, a key id) that a later call uses becomes a fixture variable, so a replay uses the id the new call returns. The Steps list shows **keeps** and **uses** per step, an unlink button undoes it, and a **Link ids** switch turns it off.
- A **Check** button in the fixture editor: it reads the steps without calling the emulator and reports unknown operations, missing or mistyped fields, variables nothing captures, steps that send again on every replay and deletes that undo a create. A failed run in the History has **Resume from step N**.
- **Fixture variables**: a step can keep values from its response (`capture`) and later steps use them as `{{name}}`, for ids the emulator makes up. A step that uses a variable nothing has set fails without calling the emulator, the history shows which names a step kept (never the values), and **Copy as AWS CLI script** turns them into shell variables.
- A pending SNS subscription (http, https, email, sms) shows its delete button disabled, with the reason, instead of no button at all: SNS cannot unsubscribe a pending subscription, so it is removed only by deleting the topic. The Subscribe dialog says so up front.
- The SNS Subscribe dialog checks `http` and `https` endpoints (the URL must start with the protocol's own scheme) and says what is wrong, instead of the emulator's `InvalidParameter: Endpoint`.
- A **Delivery** column on an SNS topic's subscriptions: **delivers**, **needs permission** (with a **Fix** button that adds the missing function or queue policy statement), **endpoint missing** or **unknown**, and a count in the tab title. Before, a Lambda or queue subscribed from the CLI or an SDK without the permission silently received nothing.
- **Copy as AWS CLI**: the operation runner copies the request as an `aws` command, and the recorder drawer and fixture editor copy a step, or all steps as a script (with a `sleep` where a replay pauses). The activity log still stores no inputs.

### Changed

- Bumped the AWS Emulator to 1.0.624.

### Fixed

- The restart recovery settings keep the saved **Replay automatically** choice when a baseline fixture is picked before the saved settings have loaded. Before, the switch stayed off, and saving would turn automatic replay off.
- The Lambda **Logs** tab no longer shows an empty extra run for a cold start on newer emulators, which write an `INIT_START` line before the first `START`.

## [0.3.0] - 2026-11-17

### Added

- A **Logs** tab on a Lambda function with its recent runs (from the Invoke tab, the AWS CLI or an SDK, or an SNS subscription): status, duration, memory and the printed output, from the function's CloudWatch log group. JSON that a function prints (and a printed Python dict) is formatted; a **Format JSON** switch turns it off.
- A **Beautify** button in the JSON editors (operation runner, Lambda payloads, DynamoDB items, fixtures, and SNS, SQS and secret bodies).
- A **Use with the AWS CLI** button on the target overview with the exports for that emulator, ready to copy.
- The console version is shown in the header, with an **About** dialog (console, commit, emulator versions and a **Copy details** button for bug reports). Builds that are not a tagged release show their commit (`0.3.0+abc1234`) instead of the release version. `GET /api/health` returns `version` and `revision`.

### Changed

- The SNS subscribe dialog marks `http`, `https`, `email` and `sms` as "will not deliver", because the emulator never confirms those subscriptions.
- The **Help** button opens the user guide of the version you run (its release tag) instead of `main`. `DOCS_URL` still overrides it.
- Release notes link to the guide for that version.

### Fixed

- Subscribing a Lambda function to an SNS topic in the console now allows the topic to invoke it (an **Allow this topic to invoke the function** switch, on by default), as it already did for queues. Before, the function was never invoked and nothing said why.

## [0.2.0] - 2026-11-16

### Added

- S3 bucket list: a **Region** column and an **Only this region** switch, because `ListBuckets` returns buckets of every region.

### Changed

- Bumped the AWS Emulator to 1.0.471.

### Documentation

- Spelled out what a fixture cannot capture (CLI, SDK and script calls, S3 uploads), what a replay does, and that CLI credentials change on every emulator restart.

## [0.1.0] - 2026-11-15

### Added

- First public version of Emulator Console, a local web console for use with the AWS Emulator.
- Native screens for S3, DynamoDB, SQS, Lambda, SNS and Secrets Manager, and generated forms for every operation of 16 services.
- Fixtures: record what you do, replay it, and set a baseline that is replayed automatically after an emulator restart.
- Command palette (Ctrl/Cmd+K), an activity log, light and dark themes.
- The emulator build is shown next to each local target.
- Docker Compose stack: the emulator (pinned to a version and verified against AWS's signature, telemetry off by default) and the console, with its data in a SQLite file.
- User guide in `docs/`.

[Unreleased]: https://github.com/Seelan-Tech/emulator-console/compare/v0.6.1...HEAD
[0.6.1]: https://github.com/Seelan-Tech/emulator-console/compare/v0.6.0...v0.6.1
[0.6.0]: https://github.com/Seelan-Tech/emulator-console/compare/v0.5.1...v0.6.0
[0.5.1]: https://github.com/Seelan-Tech/emulator-console/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/Seelan-Tech/emulator-console/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/Seelan-Tech/emulator-console/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/Seelan-Tech/emulator-console/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/Seelan-Tech/emulator-console/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/Seelan-Tech/emulator-console/releases/tag/v0.1.0
