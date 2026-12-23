# CloudWatch Logs

_Since 0.6.0._

**CloudWatch Logs** lists the log groups of the target and opens the events in them. A Lambda function that is allowed to write logs gets a group named `/aws/lambda/<function>` on its first run; anything else can write to one too (the AWS CLI, an SDK, the **Send events** tab).

![The log groups](../images/logs-groups.png#gh-light-mode-only)
![The log groups](../images/logs-groups-dark.png#gh-dark-mode-only)

## Log groups

The list shows each group's **Retention**, the size stored and when it was created. **Filter log groups** narrows it by name. **Create log group** takes a name (letters, digits and `. - _ / #`) and an optional retention.

## A log group

Open one to see its ARN, with a link to the function if it is a Lambda group.

![The events of a log group](../images/logs-events.png#gh-light-mode-only)
![The events of a log group](../images/logs-events-dark.png#gh-dark-mode-only)

- **Events** shows the events of the whole group, newest first, for the time window you choose (15 minutes to 7 days). **Filter pattern** uses CloudWatch's own syntax: a word (`ERROR`), a phrase (`"payment failed"`), alternatives (`?ERROR ?WARN`), or a test on JSON lines (`{ $.level = "ERROR" }`). **Stream** narrows it to one stream. Lines that say `ERROR`, `WARN` and so on (or have a JSON `level`) get a coloured edge, and **Format JSON** spreads JSON and Python dicts over several lines. **Auto-refresh** looks again every 4 seconds, and the copy button copies what is on screen. At most 2,500 events are read for a window; narrow the window or the pattern to see the rest.
- **Streams** lists the group's streams, the ones that wrote last first. **View events** opens the Events tab on that stream, and the bin deletes the stream with its events.
- **Send events** writes events by hand: pick a stream or type a new name, put one event per line and press **Send**. Every line is stamped with the current time. Use it to try a filter pattern, or to give a dashboard something to read.
- **Settings** sets the **Retention** (the values CloudWatch allows: 1 to 3653 days, or never), edits the group's **Tags** and deletes the group, after you type its name.

Creating a group, sending events and the other changes are recorded as [fixture](../fixtures.md) steps like any other action. Reading events is not.

## What the emulator does

- A function writes to its group only if its role allows `logs:CreateLogGroup`, `logs:CreateLogStream` and `logs:PutLogEvents`; without them there is no group at all.
- Logs can lag a few seconds behind the run that wrote them; use **Auto-refresh** or the refresh button.
