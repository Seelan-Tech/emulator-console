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

A machine runs as an IAM role, and a Task state fails with "not authorized to assume the provided role" unless the role's trust policy lets `states.amazonaws.com` assume it. The Create dialog lists only the roles that do, says how many others it left out, and **Create a role** makes one named after the machine with exactly that trust policy (it has no permissions of its own: the emulator checks the trust, and your Lambda functions and queues keep their own policies).

On a machine's page the role is marked **Step Functions can use it** or **Step Functions cannot assume it**. When it cannot and the machine has a Task state, the page says which will fail and why, and so does **Start execution** before it runs. It does not stop you: start it anyway to see the failure.

## Executions

A machine's page has **Executions** and **Definition** tabs.

- **Executions** lists the latest 50 with their status (`RUNNING`, `SUCCEEDED`, `FAILED`, `TIMED_OUT`, `ABORTED`) and when they started and finished. While one is `RUNNING` the list refreshes every two seconds, then stops. An **Express** machine keeps no history, so it says so instead.
- **Start execution** takes an input (JSON, checked before it is sent) and an optional name; a unique one is chosen if you leave it empty.
- **Definition** is the editor with **Save definition** (disabled until something changed and there are no errors).

Starting an execution is always a button: it runs the machine, and whatever its tasks call.

## Not here yet

Opening an execution to see each state it went through, with its input, output and the error of one that failed, and a diagram of the definition, are planned. Until then use the [operation runner](other-services.md) (`GetExecutionHistory`).
