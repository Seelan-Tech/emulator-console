# Step Functions

Since 0.5.0. **Step Functions** has its own screens: state machines, their definitions and their executions. (The emulator runs state machines for real: a Pass, Wait or Choice state executes, and so does a Task that calls a function or a queue.)

## State machines

![The state machines](../images/sfn-machines.png#gh-light-mode-only)
![The state machines](../images/sfn-machines-dark.png#gh-dark-mode-only)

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

## The diagram

A machine's **Diagram** tab draws its definition: a **Start** arrow into the first state, a box per state (with its kind and what it does: the function or integration a Task calls, how long a Wait waits, how many choices a Choice has), and a line for every way a state can go next. A line from a Choice says its condition (`$.n > 5`), the default says **default**, and a `Catch` is a dashed red line saying which errors it catches. A **Parallel**'s branches and a **Map**'s iterator are drawn as small diagrams of their own, under the one that holds them. A state nothing leads to is listed as **Not reachable**. Below the drawing a table lists the same transitions, for a screen reader or to copy a name.

## Executions

A machine's page has **Executions** and **Definition** tabs.

- **Executions** lists the latest 50 with their status (`RUNNING`, `SUCCEEDED`, `FAILED`, `TIMED_OUT`, `ABORTED`) and when they started and finished. Each name opens the execution. While one is `RUNNING` the list refreshes every two seconds, then stops. An **Express** machine keeps no history, so it says so instead.
- **Start execution** takes an input (JSON, checked before it is sent). It opens pre-filled with what the definition's choices read: for a Choice on `$.n > 5` the input is `{"n": 6}`, so the first branch runs; it is `{}` when nothing is read. Edit it freely. The name is optional: a unique one is chosen if you leave it empty. It then opens the execution so you can watch it.
- **Definition** is the editor with **Save definition** (disabled until something changed and there are no errors).

Starting an execution is always a button: it runs the machine, and whatever its tasks call.

## An execution

![An execution of a state machine](../images/sfn-execution.png#gh-light-mode-only)
![An execution of a state machine](../images/sfn-execution-dark.png#gh-dark-mode-only)

An execution's page shows its status, when it started and finished, how long it took, and its **input** and **output**. While it runs the page refreshes every two seconds. **Stop** (with a confirmation) ends a running one; it shows as `ABORTED`.

**States** lists every state it entered, in order, with its kind, how long it took and whether it succeeded, failed or was stopped (in words as well as colour). A state inside a Parallel or Map is indented under it. A Task also shows what it called (`sqs:sendMessage`, or the function's ARN) and, when it was tried more than once, how many **attempts** it took. Open a row for the state's input and output, and the events behind it (`TaskScheduled → TaskStarted → TaskFailed`); a failed state is open already.

When an execution fails, **Why it failed** sits above everything: the state it failed in, the error, the cause as the emulator gave it, and a plain sentence when the cause is a known one: a role that cannot be assumed, a policy that does not allow an action (it names the action and the resource), something a state calls that does not exist, a path the state reads that the input does not have (it names the state and the path, for example a Choice on `$.n` started with `{}`), a timeout. A failure that a `Catch` handled does not fail the execution: the state shows its error, and the execution carries on.

**Path** draws the same diagram with what this execution did: the states it entered are outlined by how they ended (green succeeded, red failed, blue running, amber stopped, and the word is there for a screen reader), the lines it followed are bold, and the states and lines it did not use are dimmed. A state that ran more than once shows how its last run ended.

Only the first 3,000 events are read; an execution with more says so, and the rest is available through `GetExecutionHistory` in the [operation runner](other-services.md).

## The designer

![The state machine designer](../images/sfn-designer.png#gh-light-mode-only)
![The state machine designer](../images/sfn-designer-dark.png#gh-dark-mode-only)

Since 0.5.0. **Open in designer** on a machine's page (or **Design a state machine** on the list, to make a new one) opens a page with three views of one state machine, **Design**, **Code** and **Config**, the way the AWS console's workflow editor arranges them. What you change is a draft until **Save**.

- **Design** is the canvas to build on. The workflow runs from top to bottom. A **Flow** panel beside it (above it on a narrow screen) holds the states you can add: **Flow** (**Pass**, **Wait**, **Succeed**, **Fail**), **Logic** (**Choice**, **Parallel**, **Map**) and **Actions** (**Invoke function** for Lambda, **Send message** for SQS, **Publish message** for SNS, **Get item** and **Put item** for DynamoDB, **Put events** for EventBridge, **Start execution** for Step Functions); drop one anywhere on the canvas and it goes to the nearest **+**, which sits on every line and after a state that ends the workflow.
  - **Add a state** by dragging one from the bar onto a **+**, by clicking a **+** and choosing one, or by clicking a kind in the bar to pick it up and then clicking a **+** (Escape puts it down). Every **+** can be reached with Tab and used with Enter. A new state is picked at once, and the line is joined up through it. **Succeed** and **Fail** end the workflow, so they are only offered after the last state, never in the middle of a line.
  - **Pick a state** (click it, or Tab to it and press Enter) to change it in the panel at the right, which has the tabs the AWS console's editor has: **Configuration** (the name, a comment, what the state does: a Pass's result, a Wait's seconds or timestamp or paths, a Fail's error and cause, a Task's action and timeout, and which state comes **next** or the end of the workflow), **Input** (the input path, and parameters), **Output** (the result selector, result path and output path), **Error handling** (for a Task, Parallel or Map: **Retry** and **Catch** rows) and **Definition** (the state as JSON, for anything the forms do not cover). A path field is empty for the default, `null` to discard, or a path starting with `$`; a value that is wrong is said and not applied.
  - **Logic.** A **Choice** is added with one rule and two branches, **Then** and **Else**, that join the line again (after the last state, both end the workflow). Its Configuration tab lists the **Rules**: each is a path in the input (`$.order.total`), a condition (is equal to, matches, is less than, is at least, is a time before, is present, is null, and so on), a value, and the state to **go to**; a value that does not fit the condition (text where a number is needed) is said and not applied. **Otherwise go to** picks the default, or none, which makes the workflow fail when no rule holds. A rule with several comparisons (`And`, `Or`, `Not`) is shown and can be sent elsewhere, and is edited in the **Definition** tab. A **Parallel** is added with two branches and a **Map** with the flow it repeats; each is a canvas of its own under the workflow, with the same **+** markers and the same inspector, so you build it the way you build the workflow. A Parallel has **Add branch** and a **Remove** per branch; a Map has its **Items path** and how many **items run at once**. State names are unique across the whole machine, branches included. A Choice with rules cannot be deleted until its rules are removed, and a state a Choice or catcher goes to cannot be deleted until that rule is changed.
  - **An action** is a Task state that calls a service through a Step Functions integration (`arn:aws:states:::sqs:sendMessage` and the like). Its Configuration tab names what it calls and has the resource to call: a function, queue, topic, table or state machine, with the ones that exist in the emulator offered as you type (any value is accepted), and the JSON the call takes (a DynamoDB key or item, EventBridge entries). The rest of the call's parameters, including values taken from the input (`MessageBody.$`), are in the **Input** tab; an edit in one place changes only its own key. A Task with any other Resource (a function ARN, say) shows the Resource as text.
  - **Error handling** lists a state's **Retry** rows (errors, interval, max attempts, backoff rate) and **Catch** rows (errors, the state to go to, the result path). Errors are typed as a comma separated list (`States.ALL`, `States.TaskFailed`, `States.Timeout`, or a name of your own). A catch shows on the canvas as a dashed line.
  - **The role** is checked against the actions the machine uses: when the role Step Functions runs the machine as does not allow what an action calls (for example `sqs:SendMessage`), a notice above the canvas says so, naming the state, and **Add permissions** adds a policy called `designer-actions` to the role with what is missing (on any resource: narrow it later). Without it the state fails when the machine runs. The check reads the role's inline and attached policies; if it cannot read them, it says nothing.
  - **Test** is a tab of every state: it runs that state alone, with an input you give it, using the emulator's `TestState`, and shows the status (it worked, it failed, a Retry would run it again, or a Catch took the error on), where the workflow goes next, the output, the same explanation of a failure an execution gets, and the **Steps** the input went through (after the input path, the parameters, the result, the result selector and the result path). It tests the state as it is now, unsaved changes included, with the machine's role for a Task. The input starts with what a Choice reads, or `{}`; after a run, **Use the input from the last run** fills in what that state got in it, so a state that failed can be tried again with the input it failed on.
  - **Run** (beside Save, for a machine that exists) starts an execution of the saved machine, from the same dialog as on the machine's page, and stays on the canvas: a **Run** panel above it shows the status (every second until it finishes), why it failed or what it returned, a link to the execution's page and **Stop** while it runs. The path is drawn on the canvas as on the execution page: the states it entered are outlined by how they ended, the lines it followed are bold, and the rest is dimmed. Changing the workflow after a run hides the path (it would no longer match) and Run waits for a save. **Clear the run** (the × in the panel) takes it away.
  - **Rename** a state and every place that goes to it follows. **Delete** (the bin icon) joins the line up around it; it is refused for the only state, and for a state a Choice or a catcher goes to (change that in the Code view first).
  - Every change is a new definition, so **Undo** and **Redo** work, the Code view shows it at once, and the picked state stays picked when you look at another view.
  - A machine or state in **JSONata** mode shows only the **Definition** tab. Whatever the canvas does not touch (any field, in any state, and the machine's own fields) is left exactly as it was; the text is re-indented the first time the canvas changes it.
- **Code** is the definition as text, with the diagram beside it and **Problems** underneath. After a short pause the emulator checks the definition (`ValidateStateMachineDefinition`) and its diagnostics are listed with the line they point at and the state they are in; until it answers, or if it cannot be asked, the page's own checks are shown and the list says **checked here**. A new machine can start over from a template.
- **Config** has the machine's settings: its name and type (fixed once it exists), the **execution role** (type an ARN, pick one Step Functions can use, or **Create a role**, with the same trust and task policy as the Create dialog), **logging** (a level and a CloudWatch Logs log group; the role must be allowed to write to it, or saving is refused), **tracing**, and **tags**. For an existing machine it also lists its published **versions** and **aliases**: **Publish version** snapshots what is stored (so it waits for a save), and **Create alias** points a name at a version. Those act at once; they are not part of the draft.

The header has **Undo** and **Redo** (a run of typing is one step), **Discard**, an **Unsaved changes** marker, a count of problems, and **Save** (**Create** for a new machine). Save sends only what changed: one `UpdateStateMachine` with the definition, role, logging or tracing that differ, and tags added or removed one by one. It is disabled while the definition is not valid JSON or has a structural error (a missing `StartAt`, a `Next` to nothing) and while a setting is wrong (no role, logging without a log group, a duplicate tag key); a problem only the emulator finds does not block it, because the emulator is the judge and will say. Leaving with unsaved changes asks first.

## An example to import

[`examples/fixtures/step-functions-showcase.fixture.json`](../../examples/fixtures/step-functions-showcase.fixture.json) is a [fixture](../fixtures.md#examples) that builds a machine using every state, logic state and action above, with the roles, function, queue, topic, table and child machine it calls, runs it once and checks the result. Import it on the **Fixtures** page, replay it on a target, and open `showcase-orders` in the designer.

## In Message flow and in fixtures

Each state machine is a box in [Message flow](../message-flow.md), with a line named after the Task state to the queue, function or topic it calls (and a DynamoDB table by name). The line says **needs permission** when the machine's role cannot be assumed by Step Functions, **endpoint missing** when the target does not exist, and **not checked** otherwise: the role's permissions are not read, so a missing policy still only shows up in the execution. A task whose target comes from its input (`QueueUrl.$`) has no line.

In a [fixture](../fixtures.md), **Add an assertion…** offers **A state machine's latest execution has a status**: it reads the latest execution of a machine and checks its status (`SUCCEEDED` unless you change it), retrying for up to 20 seconds so a run that is still going is waited for.
