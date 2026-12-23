# IAM

_Since 0.6.0._

**IAM** is where you see and change who can do what: **roles** (what a service such as Lambda or Step Functions assumes), **users** (with access keys), **groups** and the **policies** that give them permissions. The list has a tab for each; **Create** makes a new one, and the search box narrows the tab you are on.

![The roles](../images/iam-roles.png#gh-light-mode-only)
![The roles](../images/iam-roles-dark.png#gh-dark-mode-only)

## Roles

Open a role to see its ARN and these tabs:

![A role and its permissions](../images/iam-role.png#gh-light-mode-only)
![A role and its permissions](../images/iam-role-dark.png#gh-dark-mode-only)

- **Permissions**: the managed policies **attached** to the role (**Attach policy** offers your policies, or the AWS managed ones) and its **inline policies**, written on the role itself (**Add inline policy**, the pencil to edit, the bin to delete). **Detach** removes a managed policy without deleting it.
- **Trust policy**: a table of who may assume the role, and the document in an editor. A trust policy must name a `Principal`; the screen says so before you save.
- **Details**: the description, the maximum session length (3600 to 43200 seconds) and **tags**.
- **Test access**: type actions (`s3:GetObject`, `sqs:SendMessage`) and resources (`*` for any) and press **Test access**. The emulator answers **Allowed**, **Not allowed** (nothing allows it) or **Denied by a statement**, and names the policy that decided. Use it to find out why a function gets `AccessDenied` before you run it.
- **Delete**.

**Create role** asks for a name, the service that may assume it (Lambda, Step Functions, EventBridge and others) and a trust policy you can edit. Permissions come next, on the role's page.

## Users and groups

A **user** has the same Permissions, Details (tags), Test access and Delete tabs, plus **Groups** (join or leave) and **Access keys**. **Create access key** shows the key's secret once, in a dialog: copy it then, because it cannot be read again. A key can be **deactivated** and reactivated, or deleted; a user can have two. A **group** has **Permissions**, **Members** and **Delete**.

## Policies

**Policies** lists yours; the menu beside the search box switches to the **AWS managed** ones (read-only: you can open and attach them, not change them).

- **Document** shows what the policy allows or denies in a table, and the JSON beside it.
- **Versions**: every version of a policy (up to five). **New version** starts from the current document and becomes the default; **Make default** points the policy at an older version, and everything it is attached to follows at once. A version that is not the default can be deleted.
- **Attached to**: the roles, users and groups that use the policy.
- **Delete** is available once nothing uses the policy. Detach it from each first.

## Deleting

IAM refuses to delete a role, user or group that still has policies, keys or members. **Delete** therefore empties it first, one step at a time: it detaches the managed policies, deletes the inline ones, deletes a user's access keys and removes it from its groups (or removes a group's members), and then deletes the entity. If a step fails, the screen says which and leaves the rest as it is. A policy's other versions are deleted with the policy.

## Fixtures and secrets

Creating or changing roles, users, groups and policies is recorded as [fixture](../fixtures.md) steps, so an emulator restart can be replayed. The secret of a new access key is **not** recorded: only the call to create the key is, and replaying it makes a new key with a new secret. A fixture check on an IAM response never quotes the response. See [Security](../security.md#fixtures-can-contain-secrets).

## What the emulator does

- It evaluates policies much as IAM does: **Test access** answers from the role's or user's own policies (inline and attached). Treat a decision as a good guide, not proof for every condition key or service.
- Deleting a role or a user that still has policies is refused with a conflict, as in AWS. A policy cannot be deleted while it is attached or has other versions.
- The operations the screen does not cover (instance profiles, login profiles, MFA devices, OpenID and SAML providers, permissions boundaries, account settings) are in [All operations](other-services.md).
