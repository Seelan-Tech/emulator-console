<div align="center">

[![Emulator Console](docs/assets/headline.svg)](https://github.com/Seelan-Tech/emulator-console)

**A local web console for the [AWS Emulator](https://github.com/aws/aws-emulator).**
Browse and change resources, see how they connect, and rebuild your setup after every restart.

[![Release](https://img.shields.io/github/v/release/Seelan-Tech/emulator-console?label=release&display_name=tag)](https://github.com/Seelan-Tech/emulator-console/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/Seelan-Tech/emulator-console/ci.yml?branch=main&label=CI)](https://github.com/Seelan-Tech/emulator-console/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Image](https://img.shields.io/badge/ghcr.io-emulator--console-2496ED?logo=docker&logoColor=white)](https://github.com/Seelan-Tech/emulator-console/pkgs/container/emulator-console)

[Quick start](#quick-start) · [What you get](#what-you-get) · [Screenshots](#screenshots) · [Documentation](#documentation) · [Contributing](#contributing)

</div>

> **Scope.** Emulator Console is a developer tool for your own machine, next to your own emulator, while you build and test an application. It is not designed to be hosted, shared over a network or exposed to the internet.

## What is Emulator Console?

The AWS Emulator speaks the real AWS wire protocols but has no UI. Emulator Console adds one: native screens for the services you use most, a diagram of how they connect, generated forms for everything else, and an activity log of what changed.

The emulator also keeps everything in memory, so every restart wipes your resources and changes its credentials.

|  | The problem | The answer |
| --- | --- | --- |
| **State** | Every restart wipes your resources | **Record** your setup once as a *fixture* |
| **Credentials** | They change on every restart | The console notices and re-reads them |
| **Recovery** | Rebuilding by hand takes time | A *baseline* fixture **replays** automatically, or with one click |

## What you get

- **Native screens** for [S3](docs/services/s3.md), [DynamoDB](docs/services/dynamodb.md), [SQS](docs/services/sqs.md), [Lambda](docs/services/lambda.md), [SNS](docs/services/sns.md), [EventBridge](docs/services/eventbridge.md), [Kinesis](docs/services/kinesis.md), [Step Functions](docs/services/step-functions.md), [Secrets Manager](docs/services/secrets-manager.md), [CloudWatch Logs](docs/services/cloudwatch-logs.md), [SSM Parameter Store](docs/services/parameter-store.md), [IAM](docs/services/iam.md) and [KMS](docs/services/kms.md).
- **A state machine designer** to build Step Functions on a canvas, test a single state and watch a run.
- **[Message flow](docs/message-flow.md)**: a diagram of how topics, queues, functions and rules connect, with a check that each subscription really delivers, and **Trace a message** to follow one through.
- **[Fixtures](docs/fixtures.md)**: record what you do, replay it to rebuild state, add assertions, and export them as JSON to commit next to your code.
- **Any operation of 16 services** from forms generated from the AWS SDK's own schemas ([other services](docs/services/other-services.md)).
- **An activity log** of every call and a **[command palette](docs/command-palette.md)** (**Ctrl/Cmd+K**) to jump to a page, resource or operation.

## Screenshots

<table>
<tr>
<td width="50%" align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/flow-dark.png">
  <img src="docs/images/flow.png" alt="A diagram of how topics, queues and functions connect, with delivery problems marked">
</picture>

<sub><b>Message flow</b></sub>

</td>
<td width="50%" align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/sfn-designer-dark.png">
  <img src="docs/images/sfn-designer.png" alt="Building a Step Functions state machine on a canvas">
</picture>

<sub><b>State machine designer</b></sub>

</td>
</tr>
<tr>
<td width="50%" align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/fixtures-dark.png">
  <img src="docs/images/fixtures.png" alt="Recorded fixtures, ready to replay">
</picture>

<sub><b>Fixtures</b></sub>

</td>
<td width="50%" align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/dynamodb-query-dark.png">
  <img src="docs/images/dynamodb-query.png" alt="Querying a table with a generated key condition">
</picture>

<sub><b>DynamoDB</b></sub>

</td>
</tr>
</table>

## Quick start

You need Docker with Compose v2.

```sh
git clone https://github.com/Seelan-Tech/emulator-console.git
cd emulator-console
docker compose up -d --build     # builds and starts the emulator and the console
open http://127.0.0.1:3000       # the "Local emulator" target is ready
```

There is no login: every port is published on `127.0.0.1` only, and requests with any other `Host` header are refused. Set your own `APP_SECRET` before you store anything you care about.

The stack builds the emulator image from AWS's own signed package at a pinned version (it is downloaded when you build, never redistributed here), and starts it with the emulator's anonymous telemetry **off**; see [Emulator setup](docs/emulator-setup.md#telemetry) to change that. Already running an emulator? See [running it locally](docs/deployment.md).

## Documentation

The full **[user guide](docs/index.md)** describes the latest release; `main` may be ahead. To read the guide for the version you run, open the repository at that release's tag (`https://github.com/Seelan-Tech/emulator-console/tree/v<version>/docs`); the **Help** button in the app does exactly that.

| Start here | Go deeper |
| --- | --- |
| [Getting started](docs/getting-started.md) | [Message flow](docs/message-flow.md) and [fixtures and replay](docs/fixtures.md) |
| [Concepts](docs/concepts.md) | [Emulator setup, versions and telemetry](docs/emulator-setup.md) |
| [Service guides](docs/index.md#where-to-start) | [Configuration](docs/configuration.md) and [API](docs/api.md) |
| [Troubleshooting](docs/troubleshooting.md) | [Security](docs/security.md) and the [developer guide](docs/developer-guide.md) |

## Contributing

Issues and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first, and the [code of conduct](CODE_OF_CONDUCT.md). Report security problems privately, as described in [SECURITY.md](SECURITY.md).

```sh
npm ci && cp .env.example .env     # set APP_SECRET
npm run dev                        # the SQLite database is created in ./data
npm run verify                     # lint, format, types, tests, build
```

If the console saves you time, a star on the repository helps others find it.

## License

[MIT](LICENSE), copyright Seelan Technologies LLC. The AWS Emulator is a separate project with its own license; this repository does not contain it.

## Disclaimer

Emulator Console is an independent open-source project. It is not affiliated with, endorsed by or sponsored by Amazon Web Services or Amazon.com, Inc. "AWS" and "Amazon Web Services" are trademarks of Amazon.com, Inc. or its affiliates; they are used here only to say what the project works with.

---

<div align="center">

Maintained by [Seelan Technologies LLC](https://www.seelantech.com)

</div>
