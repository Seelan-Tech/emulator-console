# Step Functions

Since 0.5.0. **Step Functions** has its own screens: state machines, their definitions and their executions. (The emulator runs state machines for real: a Pass, Wait or Choice state executes, and so does a Task that calls a function or a queue.)

## State machines

**Step Functions** lists the machines with their type, when they were created and how the last execution went. **Create state machine** takes:

- a **name** (1 to 80 characters, with no spaces, control characters or any of the characters < > { } [ ] ? * \" # % \\ ^ | ~ $ & , ; : / or a backtick);
- a **type**, Standard or Express;
- a **template** to start from (pass and succeed, wait then choose, invoke a Lambda function, send a message to a queue) in an editor you can change;
- a **role ARN**.

The definition is read as you type, without calling the emulator, and these are said at once: not valid JSON, no `StartAt`, a `Next` or `Default` or `Catch` that names a state that is not there, a state with no `Next` that does not end, and (as a warning) a state nothing leads to. Parallel branches and Map iterators are checked in their own scope. The emulator is the final judge: a definition it refuses is shown with its error.

Deleting a machine asks you to type its name, and stops its running executions.

## The role

A machine runs as an IAM role, and the emulator checks it as AWS does, in two ways:

- **Trust.** The role's trust policy must let `states.amazonaws.com` assume it, or a Task state fails with "not authorized to assume the provided role".
- **Permissions.** The role needs a policy that allows what the Task calls (`lambda:InvokeFunction`, `sqs:SendMessage`, `sns:Publish`, and so on), or the state fails with "is not authorized to perform: … because no identity-based policy allows" it.

The Create dialog lists only the roles that trust Step Functions and says how many others it left out. **Create a role** makes one named after the machine with that trust policy and a policy called `task-integrations` that allows `lambda:InvokeFunction`, `sqs:SendMessage`, `sns:Publish`, the DynamoDB item operations, `events:PutEvents` and `states:StartExecution` on any resource. That is broad on purpose, for a local emulator: narrow it in IAM when you want to test a tighter policy.

On a machine's page the role is marked **Step Functions can use it** or **Step Functions cannot assume it**. When it cannot and the machine has a Task state, the page says which will fail and why, and so does **Start execution** before it runs. It does not stop you: start it anyway to see the failure. A missing permission cannot be seen in advance; it shows up in the execution, with the action named.

## Executions

A machine's page has **Executions** and **Definition** tabs.

- **Executions** lists the latest 50 with their status (`RUNNING`, `SUCCEEDED`, `FAILED`, `TIMED_OUT`, `ABORTED`) and when they started and finished. Each name opens the execution. While one is `RUNNING` the list refreshes every two seconds, then stops. An **Express** machine keeps no history, so it says so instead.
- **Start execution** takes an input (JSON, checked before it is sent) and an optional name; a unique one is chosen if you leave it empty. It then opens the execution so you can watch it.
- **Definition** is the editor with **Save definition** (disabled until something changed and there are no errors).

Starting an execution is always a button: it runs the machine, and whatever its tasks call.

## An execution

An execution's page shows its status, when it started and finished, how long it took, and its **input** and **output**. While it runs the page refreshes every two seconds. **Stop** (with a confirmation) ends a running one; it shows as `ABORTED`.

**States** lists every state it entered, in order, with its kind, how long it took and whether it succeeded, failed or was stopped (in words as well as colour). A state inside a Parallel or Map is indented under it. A Task also shows what it called (`sqs:sendMessage`, or the function's ARN) and, when it was tried more than once, how many **attempts** it took. Open a row for the state's input and output, and the events behind it (`TaskScheduled → TaskStarted → TaskFailed`); a failed state is open already.

When an execution fails, **Why it failed** sits above everything: the state it failed in, the error, the cause as the emulator gave it, and a plain sentence when the cause is a known one: a role that cannot be assumed, a policy that does not allow an action (it names the action and the resource), something a state calls that does not exist, a timeout. A failure that a `Catch` handled does not fail the execution: the state shows its error, and the execution carries on.

Only the first 3,000 events are read; an execution with more says so, and the rest is available through `GetExecutionHistory` in the [operation runner](other-services.md).

## Not here yet

A diagram of the definition, with the path an execution took, and state machines in [Message flow](../message-flow.md) are planned.
