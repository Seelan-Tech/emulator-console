# SSM Parameter Store

_Since 0.6.0._

**SSM** (the sidebar entry, Systems Manager) opens **Parameter Store**: the configuration values and secrets your functions and services read by name. Names are paths such as `/app/db/host`, so the list works like folders.

![The parameters of a folder](../images/ssm-parameters.png#gh-light-mode-only)
![The parameters of a folder](../images/ssm-parameters-dark.png#gh-dark-mode-only)

## Parameters

The list shows what is directly under the path you are in: **folders** (with how many parameters are below each) and the parameters themselves, each with its **Type**, **Version**, when it was last modified and its description. The path above the table (`All / app / db`) takes you back up. **Search all parameters** looks at every name at once, whatever folder you are in.

**Create parameter** starts with the path you are in. It takes a **Name**, a **Type** and a **Value**, and an optional description:

| Type           | Use it for                                                                |
| -------------- | ------------------------------------------------------------------------- |
| `String`       | Plain text.                                                               |
| `StringList`   | Comma-separated values, shown one per line.                               |
| `SecureString` | Passwords and tokens: stored encrypted, shown only when you ask for them. |

A name may use letters, digits and `. - _ /`, up to 15 levels deep. Parameters can also have no slash at all (`my-setting`); they show at the top.

## A parameter

Open one to see its ARN, version and tier.

![A parameter and its value](../images/ssm-parameter.png#gh-light-mode-only)
![A parameter and its value](../images/ssm-parameter-dark.png#gh-dark-mode-only)

- **Value** shows the value (JSON is spread over lines). A **SecureString** stays hidden until you press **Reveal value**, and the console asks for it decrypted only then. **New version** stores a new value and description as the next version; the earlier ones stay in History.
- **History** lists every version with its value and **Labels**. Pick a version, type a label (`prod`, `stable`) and press **Add label**; a label points at one version, and reading `/app/db/host:prod` gives that version's value. A SecureString's values are masked until you tick **Show values**.
- **Tags** can be added and removed.
- **Delete** removes the parameter with all its versions, after you type its name.

## Fixtures and secrets

Creating or changing a parameter records the call as a [fixture](../fixtures.md) step, **with the value in it**, for a SecureString too. See [Security](../security.md#fixtures-can-contain-secrets). The activity log never stores values.

## What the emulator does

- A SecureString is encrypted with the default key (`alias/aws/ssm`); reading it without decryption returns the encrypted text.
- Saving a value over an existing parameter is a new version and keeps the description unless you change it.
- The operations the screen does not cover (parameter policies, advanced tiers, data types, `GetParametersByPath`) are in [All operations](other-services.md).
