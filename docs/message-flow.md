# Message flow

Since 0.5.0. **Message flow**, at the top of a target's sidebar (or **Go to** in the [command palette](command-palette.md)), draws how messages move between the services you have: which topics deliver to which queues and functions, which queues and Kinesis streams trigger which functions, which queues are dead-letter queues of others, which rules send events from an event bus to what, and which [state machines](services/step-functions.md) call what.

## Reading the diagram

![The message flow of a target](images/flow.png#gh-light-mode-only)
![The message flow of a target](images/flow-dark.png#gh-dark-mode-only)

Columns run from sources on the left to consumers on the right. A box is a resource, and clicking it opens its screen. A line says what the connection does, in words as well as colour:

| Line | Meaning |
| --- | --- |
| **delivers** (solid green) | An SNS subscription to a queue or function that allows this topic: messages arrive. |
| **needs permission** (dashed amber) | The queue or function exists, but its policy does not allow this topic, so nothing is delivered and nothing says why. This is the same check as the [Delivery column](services/sns.md#subscriptions); fix it from the topic. |
| **endpoint missing** (dashed red) | The subscription points at a queue or function that does not exist (or is in another region). |
| **will not deliver** | An `http`, `https`, `email` or `sms` subscription. The emulator never confirms these. |
| **pending confirmation** | A subscription that has not been confirmed. |
| **triggers** | A Lambda event source mapping: the queue or [Kinesis stream](services/kinesis.md) invokes the function. A mapping that reads a stream through a consumer is drawn from the stream and says **via consumer** and its name. A mapping that is not `Enabled` says so. |
| **dead letters** (dashed grey) | The queue's redrive policy sends failed messages to this queue. |
| a **Task state's name** (a [Step Functions](services/step-functions.md) state machine) | A line from a state machine to the queue, function, topic or table one of its Task states calls. **needs permission** means Step Functions cannot assume the machine's role, so every task fails; **endpoint missing** means the target does not exist. Otherwise it says **not checked**: whether the role's policy allows the call is not read (an execution that fails says it). A task whose target comes from its input has no line. |
| a **rule's name** (an [EventBridge](services/eventbridge.md) rule) | A line from an event bus to one of the rule's targets. Its colour is the same delivery check as the target's **Delivery** column: green delivers, dashed amber needs permission, dashed red target missing, grey not checked (a target that is not a queue, function or topic). A rule that is switched off is grey and says **off**. The line itself is the rule's name, shortened; hover it for the full words, and the table below has them. |

A dashed box is something a connection names but this region does not have. An event bus is drawn once it has a rule; a bus whose rules have no target is listed under **Not connected**, and two rules that send to the same target are drawn as two lines. A rule can also send to another bus. A queue shows how many messages are waiting, in flight or delayed.

Resources with no connection are listed under **Not connected** instead of being drawn, so they do not push the connected ones aside. Below the diagram, **Connections** lists the same lines as a table: use it for a screen reader, or to copy a name.

## Trace a message

Since 0.5.0. **Trace a message**, at the top of the page, sends one real message to a topic, queue, event bus or Kinesis stream and shows where it goes. It answers "why did my message not arrive?" with the place it stopped and the reason.

![A trace of a message sent to a topic](images/flow-trace.png#gh-light-mode-only)
![A trace of a message sent to a topic](images/flow-trace-dark.png#gh-dark-mode-only)

1. Choose **Send to**: any place that something is connected to. Write the **Message**. For an event bus the form also has the event's **Event source** and **Detail type**, and starts from an event that the bus's first rule with a pattern matches. **Wait up to** says how long to look (5, 15 or 30 seconds).
2. **Send and trace** sends it once, with a `trace-id` of its own: as a message attribute and, when the message is a JSON object, as a member of it.
3. Every place the message can reach is listed with how it went, and the same words are on the diagram's boxes. The lines the message can take stay clear and the others step back.

| Result | Meaning |
| --- | --- |
| **sent** | The place the message was sent to. |
| **arrived** | Seen there: a queue held it, or a function ran after the send. |
| **arrived (taken from it)** | Not seen, but what it triggers ran, so it went through: a function took it from the queue before it could be looked at. |
| **waiting** | Not seen yet, and the time is not up. |
| **not seen** | Not seen when the time was up, with a reason where the flow has one: that the event does not match the rule's pattern (asked of the emulator with `TestEventPattern`), that the subscription may have a filter policy, or that the emulator may be slow. |
| **blocked** | Something the flow already shows stops it, so it was not looked for: a queue policy that does not let the topic or rule send, a missing endpoint, a switched-off rule, a mapping that is disabled, a subscription that is pending or never delivers. |
| **not reached** | The place before it is blocked. |
| **can't tell** | The page cannot look inside this kind of place (a bus or a stream), or the look failed. A failed look is never counted as arrived or as missing. |

If something is not seen, **Wait … longer** looks again without sending another message, and **Clear the trace** takes the result off the page.

### An example to try

[`examples/fixtures/trace-a-message.fixture.json`](../examples/fixtures/trace-a-message.fixture.json) is a [fixture](fixtures.md#examples) that builds something to trace: a topic `trace-demo-orders` with a queue that allows it (read by a function whose role may write logs) and a queue that does not, and an event bus `trace-demo-bus` whose rule delivers only events from `trace.demo`. Import it on the **Fixtures** page, **Save & run** it on a target, then open **Message flow** and **Trace a message**:

- To `trace-demo-orders`: the queue that allows it and the function **arrive** (the queue as *taken from it*, because the function empties it), and the other queue is **blocked**, with its policy named as the reason.
- To `trace-demo-bus`: the form starts with an event the rule matches, and it **arrives**. Change the **Event source** to anything else and the queue is **not seen**, because the event does not match the pattern.

### How it looks, and what it leaves alone

- **Queues are peeked at, never emptied.** Nothing is received for real, deleted or purged. The page reads each queue's message count before it sends, and peeks (a receive with a visibility timeout of 0) only when a queue holds more than it did, at most three times, because a peek counts as a receive: a queue with a redrive policy could otherwise send the message to its dead-letter queue.
- **Functions** count as having run if their logs have an event after the send. The trace id is only in the logs if the function prints its event, and the logs can lag by a few seconds, so a function is best effort. A function writes logs only if its execution role allows `logs:CreateLogGroup`, `logs:CreateLogStream` and `logs:PutLogEvents` (the emulator behaves like AWS here), and without them it leaves nothing to see: the trace then says **not seen** and names this. A queue a function reads from may be emptied by it before it is looked at, so such a queue is **arrived (taken from it)** when the function's logs show a run, and **not seen** when they do not.
- Lines to a dead-letter queue (they carry failures only) and from a state machine's tasks are not followed.
- A trace is a send like any other: it shows in the [activity log](concepts.md#activity-log), and it is never recorded as a [fixture](fixtures.md) step.

## Many resources

Since 0.5.0. Resources that are connected to each other, directly or through a shared queue, form a **flow**, and each flow is drawn on its own card, titled after where it starts ("orders, billing and 2 more") with its size and its number of problems. A hundred resources become a handful of small diagrams, not one wide one.

- With six flows or fewer every card is open. With more, only the cards with a problem are open; click a title to open or fold any card.
- **Cards with a problem come first**, then the bigger ones. A problem is a line that **needs permission**, has its **endpoint missing**, could not be checked (**unknown**), or is a trigger that is not enabled. A rule that is switched off on purpose is not counted.
- **Only connections with a problem** keeps the flows with a problem, dims their healthy lines, and lists only the problem lines in the table.
- **Search** finds the flows that have a queue, topic, function, bus or rule with that text in its name, and opens them.
- While a large target loads, the page says what it is reading ("Reading queues: 12 of 40").

## What it reads

Topics and their subscriptions, queues (their attributes, redrive policy and policy), functions, Kinesis streams, event source mappings, and event buses with their rules and targets, of the region chosen in the header, one call at a time (the emulator drops connections under parallel bursts). A service that does not answer is named in a warning, and the rest is still drawn. **Refresh** reads again; the page does not poll.

A Kinesis stream is a box with a line to each function that reads it (a mapping that reads through a consumer is drawn from the stream, and says which consumer). A stream no function reads is listed under **Not connected**. The page does not follow EventBridge archives or API destinations, or anything a function does when it runs, and it does not look at message filtering, FIFO deduplication or whether an event pattern matches anything.
