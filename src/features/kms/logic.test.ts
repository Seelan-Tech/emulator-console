import { describe, expect, it } from "vitest";

import {
  aliasName,
  aliasShort,
  bytesOf,
  canRotate,
  cleanBase64,
  dateOf,
  grantOperations,
  isBase64,
  isPending,
  KEY_TYPES,
  kmsHref,
  listHref,
  messageBytes,
  parseContext,
  showBytes,
  specLabel,
  stateLabel,
  stateVariant,
  textToBase64,
  typeLabel,
  validateAlias,
  validatePrincipal,
  validateRotationDays,
  validateWindow,
} from "./logic";

describe("links", () => {
  it("puts the key in the query, encoded", () => {
    expect(kmsHref("/t/1", "abc-123")).toBe("/t/1/kms/detail?id=abc-123");
    expect(kmsHref("/t/1", "alias/app")).toBe("/t/1/kms/detail?id=alias%2Fapp");
    expect(listHref("/t/1")).toBe("/t/1/kms");
  });
});

describe("key types", () => {
  it("offers each spec with a usage that fits it", () => {
    for (const t of KEY_TYPES) {
      expect(t.value).toBe(`${t.spec}|${t.usage}`);
      if (t.spec.startsWith("HMAC_")) expect(t.usage).toBe("GENERATE_VERIFY_MAC");
      if (t.spec.startsWith("ECC_")) expect(t.usage).toBe("SIGN_VERIFY");
      if (t.spec === "SYMMETRIC_DEFAULT") expect(t.usage).toBe("ENCRYPT_DECRYPT");
    }
  });
  it("offers an RSA key for both uses", () => {
    expect(KEY_TYPES.filter((t) => t.spec === "RSA_2048").map((t) => t.usage)).toEqual([
      "ENCRYPT_DECRYPT",
      "SIGN_VERIFY",
    ]);
  });
  it("has no duplicates", () => {
    expect(new Set(KEY_TYPES.map((t) => t.value)).size).toBe(KEY_TYPES.length);
  });
  it("names a type for people", () => {
    expect(specLabel("SYMMETRIC_DEFAULT")).toBe("Symmetric");
    expect(specLabel("RSA_2048")).toBe("RSA 2048");
    expect(specLabel("ECC_NIST_P256")).toBe("ECC NIST P-256");
    expect(specLabel("ECC_SECG_P256K1")).toBe("ECC secp256k1");
    expect(specLabel("HMAC_256")).toBe("HMAC 256");
    expect(specLabel(undefined)).toBe("—");
    expect(typeLabel("SYMMETRIC_DEFAULT", "ENCRYPT_DECRYPT")).toBe("Symmetric");
    expect(typeLabel("RSA_3072", "SIGN_VERIFY")).toBe("RSA 3072 · sign and verify");
  });
});

describe("aliases", () => {
  it("adds the prefix once", () => {
    expect(aliasName("app")).toBe("alias/app");
    expect(aliasName(" alias/app ")).toBe("alias/app");
    expect(aliasShort("alias/app/db")).toBe("app/db");
    expect(aliasShort("plain")).toBe("plain");
  });
  it("accepts what KMS accepts", () => {
    expect(validateAlias("app")).toBeNull();
    expect(validateAlias("team/app_1-b")).toBeNull();
  });
  it("refuses an empty, odd, reserved or used alias", () => {
    expect(validateAlias("")).toMatch(/Enter an alias/);
    expect(validateAlias("alias/")).toMatch(/Enter an alias/);
    expect(validateAlias("a b")).toMatch(/letters, digits/);
    expect(validateAlias("a.b")).toMatch(/letters, digits/);
    expect(validateAlias("aws/ssm")).toMatch(/reserved/);
    expect(validateAlias("x".repeat(260))).toMatch(/256/);
    expect(validateAlias("app", ["alias/app"])).toMatch(/already used/);
    expect(validateAlias("other", ["alias/app"])).toBeNull();
  });
});

describe("states", () => {
  it("labels and colours them", () => {
    expect(stateLabel("PendingDeletion")).toBe("Pending deletion");
    expect(stateLabel("Enabled")).toBe("Enabled");
    expect(stateVariant("Enabled")).toBe("success");
    expect(stateVariant("Disabled")).toBe("outline");
    expect(stateVariant("PendingDeletion")).toBe("destructive");
    expect(stateVariant("Creating")).toBe("warning");
    expect(isPending("PendingDeletion")).toBe(true);
    expect(isPending("Disabled")).toBe(false);
  });
  it("checks the deletion window (7 to 30 days)", () => {
    expect(validateWindow("7")).toBeNull();
    expect(validateWindow("30")).toBeNull();
    expect(validateWindow("6")).toMatch(/7 to 30/);
    expect(validateWindow("31")).toMatch(/7 to 30/);
    expect(validateWindow("7.5")).toMatch(/whole number/);
    expect(validateWindow("")).toMatch(/whole number/);
  });
  it("checks the rotation period (90 to 2560 days)", () => {
    expect(validateRotationDays("365")).toBeNull();
    expect(validateRotationDays("89")).not.toBeNull();
    expect(validateRotationDays("2561")).not.toBeNull();
    expect(validateRotationDays("x")).not.toBeNull();
  });
  it("rotates only a symmetric key that KMS made", () => {
    expect(canRotate({ KeySpec: "SYMMETRIC_DEFAULT", KeyManager: "CUSTOMER", Origin: "AWS_KMS" })).toBe(true);
    expect(canRotate({ KeySpec: "SYMMETRIC_DEFAULT", KeyManager: "CUSTOMER" })).toBe(true);
    expect(canRotate({ KeySpec: "RSA_2048", KeyManager: "CUSTOMER" })).toBe(false);
    expect(canRotate({ KeySpec: "SYMMETRIC_DEFAULT", KeyManager: "AWS" })).toBe(false);
    expect(canRotate({ KeySpec: "SYMMETRIC_DEFAULT", KeyManager: "CUSTOMER", Origin: "EXTERNAL" })).toBe(false);
  });
  it("writes a date that is ahead", () => {
    expect(dateOf("2027-12-18T11:16:16.092Z")).toMatch(/2027/);
    expect(dateOf(undefined)).toBe("");
    expect(dateOf("nope")).toBe("");
  });
});

describe("grants", () => {
  it("offers the operations that fit the key's use", () => {
    expect(grantOperations("ENCRYPT_DECRYPT")).toContain("Decrypt");
    expect(grantOperations("ENCRYPT_DECRYPT")).not.toContain("Sign");
    expect(grantOperations("SIGN_VERIFY")).toContain("Verify");
    expect(grantOperations("GENERATE_VERIFY_MAC")).toContain("GenerateMac");
    expect(grantOperations(undefined)).toContain("Encrypt");
  });
  it("wants an IAM ARN for the grantee", () => {
    expect(validatePrincipal("arn:aws:iam::000000000000:role/app")).toBeNull();
    expect(validatePrincipal("arn:aws:iam::000000000000:user/a/b")).toBeNull();
    expect(validatePrincipal("app")).toMatch(/IAM ARN/);
    expect(validatePrincipal("arn:aws:s3:::bucket")).toMatch(/IAM ARN/);
  });
});

describe("text and bytes", () => {
  it("round-trips UTF-8 through base64", () => {
    const b64 = textToBase64("héllo ✓");
    expect(showBytes(b64)).toEqual({ text: "héllo ✓", binary: false, bytes: 10 });
    expect(textToBase64("hello")).toBe("aGVsbG8=");
  });
  it("shows bytes that are not text as a size", () => {
    const r = showBytes("//79"); // 0xff 0xfe 0xfd
    expect(r.binary).toBe(true);
    expect(r.bytes).toBe(3);
    expect(r.text).toBe("//79");
  });
  it("recognises base64", () => {
    expect(isBase64("aGVsbG8=")).toBe(true);
    expect(isBase64("aGVs\nbG8=")).toBe(true);
    expect(isBase64("hello")).toBe(false);
    expect(isBase64("")).toBe(false);
    expect(cleanBase64(" aGVs\nbG8= ")).toBe("aGVsbG8=");
  });
  it("reads a byte field either way", () => {
    expect(bytesOf({ $base64: "aGk=" })).toBe("aGk=");
    expect(bytesOf("aGk=")).toBe("aGk=");
    expect(bytesOf(undefined)).toBeUndefined();
    expect(bytesOf({})).toBeUndefined();
  });
  it("counts the bytes of a message, not its characters", () => {
    expect(messageBytes("abc")).toBe(3);
    expect(messageBytes("é")).toBe(2);
  });
});

describe("encryption context", () => {
  it("reads key=value lines", () => {
    expect(parseContext("a=b\n\n  c = d=e ")).toEqual({ context: { a: "b", c: "d=e" } });
    expect(parseContext("")).toEqual({ context: {} });
  });
  it("names the line that is not a pair", () => {
    expect(parseContext("a=b\nnope")).toEqual({ error: "Line 2: write it as key=value" });
    expect(parseContext("=x")).toEqual({ error: "Line 1: write it as key=value" });
  });
});
