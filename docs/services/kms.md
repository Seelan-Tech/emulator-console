# KMS

_Since 0.6.0._

**KMS** is where you make and use encryption keys. The list shows every key with its alias, state, type, description and age; **Create key** makes a new one, and the search box matches an alias, an ID or a description. Keys that are **pending deletion** are hidden until you tick **Show … pending deletion** (see [Deleting](#deleting)).

![The keys](../images/kms-keys.png#gh-light-mode-only)
![The keys](../images/kms-keys-dark.png#gh-dark-mode-only)

## Creating a key

**Create key** asks for:

- **Key type**: a **symmetric** key (AES-256, to encrypt and decrypt), an **RSA** key (2048, 3072 or 4096 bits, either to encrypt and decrypt or to sign and verify), an **ECC** key (NIST P-256, P-384, P-521 or secp256k1, to sign and verify) or an **HMAC** key (to generate and verify a MAC). A key keeps its type for good.
- An **alias** (optional): a name such as `alias/orders`. Type what comes after `alias/`. It may use letters, digits, `/`, `_` and `-`, and `alias/aws/` is reserved for AWS.
- A **description** (optional).

## A key's page

- **Overview**: the key's ID and ARN, its state, type and algorithms. **Disable key** stops it being used until you **Enable key**. You can change the description. A symmetric key has **Automatic rotation**: switch it on for a period of 90 to 2560 days (365 by default) and the page shows the next rotation. To change the period, switch rotation off first.
- **Aliases**: the names the key answers to. **Add alias** and the bin work at once. An alias belongs to one key, so the screen says when one is already used.
- **Key policy**: who may use the key, as a table and as a document you can edit. Every statement needs a `Principal`; the screen says so before you save.
- **Tags**.
- **Grants**: a grant lets a principal (an IAM ARN) use the key for chosen operations without changing the key policy. **Create grant** offers the operations that fit the key's type; the bin **revokes** one.
- **Try it**: use the key. See below.
- **Delete**.

![A key's overview](../images/kms-key.png#gh-light-mode-only)
![A key's overview](../images/kms-key-dark.png#gh-dark-mode-only)

A key that AWS made for a service (such as `alias/aws/ssm`, made when you store a `SecureString` parameter) shows **AWS managed**. You can open it and read its aliases and policy, but not change it.

## Try it

What the page offers depends on what the key is for:

- **Encrypt and decrypt** (symmetric): type text, optionally an **encryption context** (one `key=value` per line), and press **Encrypt**. The ciphertext appears as base64 and is copied into **Decrypt**, which gives the text back. Decrypting with a different context fails, as in AWS. An RSA key asks for an algorithm instead of a context.
- **Sign and verify**: type a message and press **Sign**; **Verify** then says **Signature is valid**. Change the message and verify again to see **Signature does not match**.
- **MAC** (HMAC keys): **Generate MAC** and **Verify MAC**, the same way.

A message can be up to 4096 bytes. The key must be enabled.

## Deleting

KMS never deletes a key at once. **Delete** takes a **waiting period** of 7 to 30 days and a typed confirmation, and the key is then **pending deletion**: it cannot be used, and its page shows the date and **Cancel deletion**. A cancelled key comes back **disabled**; enable it to use it again. Anything encrypted with a key cannot be decrypted once the key is gone.

The emulator keeps a key pending deletion in its list until it restarts, however long the waiting period was, so the list hides them by default.

## Fixtures and secrets

Creating or changing keys, aliases, policies, tags and grants is recorded as [fixture](../fixtures.md) steps, so an emulator restart can be replayed (a replay makes new keys with new IDs, and the recorder links a key's ID between steps: see [Variables](../fixtures.md#variables)). **Try it** is not recorded: a plaintext, a ciphertext or a signature never ends up in a fixture. A fixture check on a KMS response never quotes the response. See [Security](../security.md#fixtures-can-contain-secrets).

## What the emulator does

- It behaves like KMS for the operations above: states, aliases, key policies, rotation, grants, and the errors for a disabled key, a key pending deletion or the wrong encryption context.
- The key material stays in the emulator and is lost when it restarts, as everything else is. A fixture replay makes new keys, so ciphertext made before a restart cannot be decrypted after it.
- The operations the screen does not cover (data keys, `ReEncrypt`, key import, multi-Region keys, custom key stores, `RotateKeyOnDemand`) are in [All operations](other-services.md).
