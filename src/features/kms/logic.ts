// KMS keys: names, key types, states and encodings. Pure: no React, no calls.

export const kmsHref = (base: string, id: string) => `${base}/kms/detail?id=${encodeURIComponent(id)}`;
export const listHref = (base: string) => `${base}/kms`;

export type KeyUsage = "ENCRYPT_DECRYPT" | "SIGN_VERIFY" | "GENERATE_VERIFY_MAC";

// What a key can be made as. The value is "spec|usage": RSA keys come in two kinds, so a spec alone is not enough.
export const KEY_TYPES: { value: string; spec: string; usage: KeyUsage; label: string; group: string }[] = [
  {
    value: "SYMMETRIC_DEFAULT|ENCRYPT_DECRYPT",
    spec: "SYMMETRIC_DEFAULT",
    usage: "ENCRYPT_DECRYPT",
    label: "Symmetric (AES-256): encrypt and decrypt",
    group: "Symmetric",
  },
  ...["RSA_2048", "RSA_3072", "RSA_4096"].map((spec) => ({
    value: `${spec}|ENCRYPT_DECRYPT`,
    spec,
    usage: "ENCRYPT_DECRYPT" as const,
    label: `${specLabel(spec)}: encrypt and decrypt`,
    group: "Asymmetric",
  })),
  ...["RSA_2048", "RSA_3072", "RSA_4096"].map((spec) => ({
    value: `${spec}|SIGN_VERIFY`,
    spec,
    usage: "SIGN_VERIFY" as const,
    label: `${specLabel(spec)}: sign and verify`,
    group: "Asymmetric",
  })),
  ...["ECC_NIST_P256", "ECC_NIST_P384", "ECC_NIST_P521", "ECC_SECG_P256K1"].map((spec) => ({
    value: `${spec}|SIGN_VERIFY`,
    spec,
    usage: "SIGN_VERIFY" as const,
    label: `${specLabel(spec)}: sign and verify`,
    group: "Asymmetric",
  })),
  ...["HMAC_224", "HMAC_256", "HMAC_384", "HMAC_512"].map((spec) => ({
    value: `${spec}|GENERATE_VERIFY_MAC`,
    spec,
    usage: "GENERATE_VERIFY_MAC" as const,
    label: `${specLabel(spec)}: generate and verify a MAC`,
    group: "HMAC",
  })),
];

export function specLabel(spec: string | undefined): string {
  if (!spec) return "—";
  if (spec === "SYMMETRIC_DEFAULT") return "Symmetric";
  if (spec === "ECC_SECG_P256K1") return "ECC secp256k1";
  const ecc = /^ECC_NIST_P(\d+)$/.exec(spec);
  if (ecc) return `ECC NIST P-${ecc[1]}`;
  return spec.replace("_", " ");
}

export const usageLabel = (usage: string | undefined) =>
  usage === "ENCRYPT_DECRYPT"
    ? "encrypt and decrypt"
    : usage === "SIGN_VERIFY"
      ? "sign and verify"
      : usage === "GENERATE_VERIFY_MAC"
        ? "MAC"
        : (usage ?? "—");

// "RSA 2048 · sign and verify"
export const typeLabel = (spec: string | undefined, usage: string | undefined) =>
  spec === "SYMMETRIC_DEFAULT" ? "Symmetric" : `${specLabel(spec)} · ${usageLabel(usage)}`;

// ---- aliases ----

export const ALIAS_PREFIX = "alias/";
// What is typed after the "alias/" prefix is enough; the prefix is added when it is missing.
export const aliasName = (typed: string) => {
  const t = typed.trim();
  return t.startsWith(ALIAS_PREFIX) ? t : `${ALIAS_PREFIX}${t}`;
};
export const aliasShort = (name: string) => (name.startsWith(ALIAS_PREFIX) ? name.slice(ALIAS_PREFIX.length) : name);

export function validateAlias(typed: string, taken: string[] = []): string | null {
  const name = aliasName(typed);
  const short = aliasShort(name);
  if (!short) return "Enter an alias";
  if (name.length > 256) return "An alias is at most 256 characters";
  if (!/^[A-Za-z0-9/_-]+$/.test(short)) return "Use letters, digits, / _ and - only";
  if (short.startsWith("aws/")) return "alias/aws/ is reserved for AWS managed keys";
  if (taken.includes(name)) return "That alias is already used by a key";
  return null;
}

// ---- states ----

export const isPending = (state: string | undefined) => state === "PendingDeletion";
export const stateLabel = (state: string | undefined) =>
  state === "PendingDeletion" ? "Pending deletion" : state === "PendingImport" ? "Pending import" : (state ?? "—");
export const stateVariant = (state: string | undefined): "success" | "outline" | "destructive" | "warning" =>
  state === "Enabled"
    ? "success"
    : state === "Disabled"
      ? "outline"
      : state === "PendingDeletion"
        ? "destructive"
        : "warning";

// A date that is ahead (the next rotation, the day a key is deleted): "timeAgo" only reads backwards.
export const dateOf = (d: string | undefined) =>
  d && !Number.isNaN(new Date(d).getTime())
    ? new Date(d).toLocaleDateString("en", { year: "numeric", month: "short", day: "numeric" })
    : "";

export const MIN_WINDOW = 7;
export const MAX_WINDOW = 30;
export function validateWindow(text: string): string | null {
  const n = Number(text);
  if (!text.trim() || !Number.isInteger(n) || n < MIN_WINDOW || n > MAX_WINDOW)
    return `Enter a whole number of days from ${MIN_WINDOW} to ${MAX_WINDOW}`;
  return null;
}

// Automatic rotation: a symmetric key that AWS KMS made, in use.
export const canRotate = (m: { KeySpec?: string; KeyManager?: string; Origin?: string; KeyState?: string }) =>
  m.KeySpec === "SYMMETRIC_DEFAULT" && m.KeyManager === "CUSTOMER" && (m.Origin ?? "AWS_KMS") === "AWS_KMS";

export const MIN_ROTATION_DAYS = 90;
export const MAX_ROTATION_DAYS = 2560;
export function validateRotationDays(text: string): string | null {
  const n = Number(text);
  if (!text.trim() || !Number.isInteger(n) || n < MIN_ROTATION_DAYS || n > MAX_ROTATION_DAYS)
    return `Enter a whole number of days from ${MIN_ROTATION_DAYS} to ${MAX_ROTATION_DAYS}`;
  return null;
}

// ---- grants ----

export const GRANT_OPERATIONS: Record<KeyUsage, string[]> = {
  ENCRYPT_DECRYPT: [
    "Decrypt",
    "Encrypt",
    "GenerateDataKey",
    "GenerateDataKeyWithoutPlaintext",
    "ReEncryptFrom",
    "ReEncryptTo",
    "DescribeKey",
    "CreateGrant",
    "RetireGrant",
  ],
  SIGN_VERIFY: ["Sign", "Verify", "GetPublicKey", "DescribeKey", "CreateGrant", "RetireGrant"],
  GENERATE_VERIFY_MAC: ["GenerateMac", "VerifyMac", "DescribeKey", "CreateGrant", "RetireGrant"],
};
export const grantOperations = (usage: string | undefined): string[] =>
  GRANT_OPERATIONS[(usage as KeyUsage) ?? "ENCRYPT_DECRYPT"] ?? GRANT_OPERATIONS.ENCRYPT_DECRYPT;

export const validatePrincipal = (arn: string): string | null =>
  /^arn:[^:\s]+:iam::[0-9]{12}:\S+$/.test(arn.trim())
    ? null
    : "Enter an IAM ARN, such as arn:aws:iam::000000000000:role/app";

// ---- text and bytes ----

const utf8 = new TextEncoder();
const strict = new TextDecoder("utf-8", { fatal: true });

export const toBase64 = (bytes: Uint8Array) => {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
};
export const fromBase64 = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
export const textToBase64 = (text: string) => toBase64(utf8.encode(text));

export const isBase64 = (text: string) => {
  const t = text.replace(/\s+/g, "");
  return t.length > 0 && t.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(t);
};
export const cleanBase64 = (text: string) => text.replace(/\s+/g, "");

// What bytes are, for showing them: text when they are UTF-8, else a size.
export function showBytes(b64: string): { text: string; binary: boolean; bytes: number } {
  const bytes = fromBase64(b64);
  try {
    return { text: strict.decode(bytes), binary: false, bytes: bytes.length };
  } catch {
    return { text: b64, binary: true, bytes: bytes.length };
  }
}

// A byte field of a response is {"$base64": "..."} (the runner is asked for it) or the string itself.
export const bytesOf = (v: unknown): string | undefined =>
  typeof v === "string"
    ? v
    : v && typeof v === "object"
      ? ((v as { $base64?: string }).$base64 ?? undefined)
      : undefined;

// One "key=value" per line, as an encryption context.
export function parseContext(text: string): { context: Record<string, string> } | { error: string } {
  const context: Record<string, string> = {};
  for (const [i, raw] of text.split("\n").entries()) {
    const line = raw.trim();
    if (!line) continue;
    const eq = line.indexOf("=");
    if (eq < 1) return { error: `Line ${i + 1}: write it as key=value` };
    context[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
  }
  return { context };
}

export const MAX_MESSAGE_BYTES = 4096; // Encrypt, Sign and GenerateMac take at most 4096 bytes
export const messageBytes = (text: string) => utf8.encode(text).length;
