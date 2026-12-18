"use client";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";

import { CopyButton, Spinner } from "@/components/common";
import { useTarget } from "@/components/target-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label, Select, Textarea } from "@/components/ui/input";
import { callOp, OpError } from "@/lib/aws-client";

import type { KeyMeta } from "./keys";
import {
  bytesOf,
  cleanBase64,
  isBase64,
  MAX_MESSAGE_BYTES,
  messageBytes,
  parseContext,
  showBytes,
  textToBase64,
} from "./logic";

// Using the key: encrypt and decrypt, sign and verify, or make and check a MAC. These are calls that read or compute,
// so they are made with callOp and never recorded as fixture steps (a plaintext must not end up in a fixture).
function useKms<Out>(op: string, mapError?: (e: OpError) => Out | undefined) {
  const { tid, region } = useTarget();
  return useMutation({
    mutationFn: async (input: unknown) => {
      try {
        return await callOp<Out>(tid, "kms", op, input, region, { bytes: "base64" });
      } catch (e) {
        const mapped = e instanceof OpError ? mapError?.(e) : undefined;
        if (mapped !== undefined) return mapped;
        throw e;
      }
    },
  });
}

export function TryTab({ meta }: { meta: KeyMeta }) {
  if (meta.KeyState !== "Enabled") return <p className="text-sm text-muted-foreground">Enable the key to use it.</p>;
  if (meta.KeyUsage === "SIGN_VERIFY") return <SignVerify meta={meta} />;
  if (meta.KeyUsage === "GENERATE_VERIFY_MAC") return <Mac meta={meta} />;
  if (meta.KeyUsage === "ENCRYPT_DECRYPT") return <EncryptDecrypt meta={meta} />;
  return <p className="text-sm text-muted-foreground">Use All operations for this kind of key.</p>;
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-3 rounded-lg border p-4" aria-label={title}>
      <h2 className="text-sm font-medium">{title}</h2>
      {children}
    </section>
  );
}

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function Failure({ error }: { error: Error | null }) {
  return error ? (
    <p className="text-sm text-destructive" role="alert">
      {error.message}
    </p>
  ) : null;
}

function Output({ id, label, value }: { id: string; label: string; value: string }) {
  return (
    <div className="grid gap-1.5">
      <div className="flex items-center gap-1">
        <Label htmlFor={id}>{label}</Label>
        <CopyButton value={value} label={`Copy ${label.toLowerCase()}`} />
      </div>
      <Textarea id={id} readOnly rows={3} className="font-mono text-xs" value={value} />
    </div>
  );
}

function Algorithm({
  id,
  list,
  value,
  onChange,
}: {
  id: string;
  list: string[];
  value: string;
  onChange: (v: string) => void;
}) {
  if (list.length <= 1) return null;
  return (
    <Field id={id} label="Algorithm">
      <Select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        {list.map((a) => (
          <option key={a} value={a}>
            {a}
          </option>
        ))}
      </Select>
    </Field>
  );
}

const tooLong = (text: string) =>
  messageBytes(text) > MAX_MESSAGE_BYTES ? `At most ${MAX_MESSAGE_BYTES} bytes (this is ${messageBytes(text)})` : null;

function EncryptDecrypt({ meta }: { meta: KeyMeta }) {
  const symmetric = meta.KeySpec === "SYMMETRIC_DEFAULT";
  const algs = meta.EncryptionAlgorithms ?? [];
  const [alg, setAlg] = useState(algs[0] ?? "");
  const [plain, setPlain] = useState("");
  const [context, setContext] = useState("");
  const [cipher, setCipher] = useState("");
  const [cipherContext, setCipherContext] = useState("");
  const encrypt = useKms<{ CiphertextBlob?: unknown }>("Encrypt");
  const decrypt = useKms<{ Plaintext?: unknown }>("Decrypt");
  const ctx = symmetric ? parseContext(context) : { context: {} };
  const dctx = symmetric ? parseContext(cipherContext) : { context: {} };
  const encError = "error" in ctx ? ctx.error : tooLong(plain);
  const decError =
    "error" in dctx ? dctx.error : cipher.trim() && !isBase64(cipher) ? "The ciphertext is not base64" : null;
  const withContext = (c: Record<string, string>) => (Object.keys(c).length ? { EncryptionContext: c } : {});
  const decoded = decrypt.data?.Plaintext !== undefined ? bytesOf(decrypt.data.Plaintext) : undefined;
  const shown = decoded !== undefined ? showBytes(decoded) : null;
  const out = bytesOf(encrypt.data?.CiphertextBlob);

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Block title="Encrypt">
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if ("error" in ctx) return;
            encrypt.mutate(
              {
                KeyId: meta.KeyId,
                Plaintext: { $base64: textToBase64(plain) },
                ...(symmetric ? withContext(ctx.context) : { EncryptionAlgorithm: alg }),
              },
              {
                onSuccess: (r) => {
                  const b = bytesOf(r.CiphertextBlob);
                  if (b) {
                    setCipher(b);
                    setCipherContext(context);
                    decrypt.reset();
                  }
                },
              },
            );
          }}
        >
          <Field id="kms-plain" label="Text to encrypt">
            <Textarea id="kms-plain" rows={3} value={plain} onChange={(e) => setPlain(e.target.value)} />
          </Field>
          {symmetric ? (
            <Field
              id="kms-context"
              label="Encryption context (optional)"
              hint="One key=value per line. The same pairs are needed to decrypt."
            >
              <Textarea id="kms-context" rows={2} value={context} onChange={(e) => setContext(e.target.value)} />
            </Field>
          ) : (
            <Algorithm id="kms-enc-alg" list={algs} value={alg} onChange={setAlg} />
          )}
          {encError && plain && <p className="text-xs text-destructive">{encError}</p>}
          <Button className="justify-self-start" disabled={!plain || !!encError || encrypt.isPending}>
            {encrypt.isPending && <Spinner />} Encrypt
          </Button>
        </form>
        <Failure error={encrypt.error} />
        {out && <Output id="kms-cipher-out" label="Ciphertext (base64)" value={out} />}
      </Block>
      <Block title="Decrypt">
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if ("error" in dctx) return;
            decrypt.mutate({
              KeyId: meta.KeyId,
              CiphertextBlob: { $base64: cleanBase64(cipher) },
              ...(symmetric ? withContext(dctx.context) : { EncryptionAlgorithm: alg }),
            });
          }}
        >
          <Field id="kms-cipher" label="Ciphertext (base64)" hint="Filled in by Encrypt; paste another to decrypt it.">
            <Textarea
              id="kms-cipher"
              rows={3}
              className="font-mono text-xs"
              value={cipher}
              onChange={(e) => setCipher(e.target.value)}
            />
          </Field>
          {symmetric && (
            <Field id="kms-dcontext" label="Context to decrypt with (optional)">
              <Textarea
                id="kms-dcontext"
                rows={2}
                value={cipherContext}
                onChange={(e) => setCipherContext(e.target.value)}
              />
            </Field>
          )}
          {decError && <p className="text-xs text-destructive">{decError}</p>}
          <Button className="justify-self-start" disabled={!cipher.trim() || !!decError || decrypt.isPending}>
            {decrypt.isPending && <Spinner />} Decrypt
          </Button>
        </form>
        <Failure error={decrypt.error} />
        {shown &&
          (shown.binary ? (
            <p className="text-sm">
              {shown.bytes} bytes that are not text. <span className="text-muted-foreground">Base64: </span>
              <span className="font-mono text-xs">{shown.text}</span>
            </p>
          ) : (
            <Output id="kms-plain-out" label="Decrypted text" value={shown.text} />
          ))}
      </Block>
    </div>
  );
}

function SignVerify({ meta }: { meta: KeyMeta }) {
  const algs = meta.SigningAlgorithms ?? [];
  const [alg, setAlg] = useState(algs[0] ?? "");
  const [message, setMessage] = useState("");
  const [signature, setSignature] = useState("");
  const sign = useKms<{ Signature?: unknown }>("Sign");
  const verify = useKms<{ SignatureValid?: boolean }>("Verify", (e) =>
    e.awsName === "KMSInvalidSignatureException" ? { SignatureValid: false } : undefined,
  );
  const base = {
    KeyId: meta.KeyId,
    Message: { $base64: textToBase64(message) },
    MessageType: "RAW",
    SigningAlgorithm: alg,
  };
  const error = tooLong(message);
  const verifyError = signature.trim() && !isBase64(signature) ? "The signature is not base64" : null;
  const out = bytesOf(sign.data?.Signature);
  return (
    <div className="grid gap-4">
      <Field id="kms-message" label="Message" hint="The text to sign, and to check a signature against.">
        <Textarea
          id="kms-message"
          rows={3}
          value={message}
          onChange={(e) => {
            setMessage(e.target.value);
            verify.reset();
          }}
        />
      </Field>
      <Algorithm id="kms-sign-alg" list={algs} value={alg} onChange={setAlg} />
      {error && message && <p className="text-xs text-destructive">{error}</p>}
      <div className="grid gap-4 lg:grid-cols-2">
        <Block title="Sign">
          <Button
            className="justify-self-start"
            disabled={!message || !!error || sign.isPending}
            onClick={() =>
              sign.mutate(base, {
                onSuccess: (r) => {
                  const b = bytesOf(r.Signature);
                  if (b) {
                    setSignature(b);
                    verify.reset();
                  }
                },
              })
            }
          >
            {sign.isPending && <Spinner />} Sign
          </Button>
          <Failure error={sign.error} />
          {out && <Output id="kms-sig-out" label="Signature (base64)" value={out} />}
        </Block>
        <Block title="Verify">
          <Field
            id="kms-signature"
            label="Signature (base64)"
            hint="Filled in by Sign; change the message to see it fail."
          >
            <Textarea
              id="kms-signature"
              rows={3}
              className="font-mono text-xs"
              value={signature}
              onChange={(e) => {
                setSignature(e.target.value);
                verify.reset();
              }}
            />
          </Field>
          {verifyError && <p className="text-xs text-destructive">{verifyError}</p>}
          <Button
            className="justify-self-start"
            disabled={!message || !!error || !signature.trim() || !!verifyError || verify.isPending}
            onClick={() => verify.mutate({ ...base, Signature: { $base64: cleanBase64(signature) } })}
          >
            {verify.isPending && <Spinner />} Verify
          </Button>
          <Failure error={verify.error} />
          {verify.data && (
            <p role="status">
              {verify.data.SignatureValid === false ? (
                <Badge variant="destructive">Signature does not match</Badge>
              ) : (
                <Badge variant="success">Signature is valid</Badge>
              )}
            </p>
          )}
        </Block>
      </div>
    </div>
  );
}

function Mac({ meta }: { meta: KeyMeta }) {
  const algs = meta.MacAlgorithms ?? [];
  const [alg, setAlg] = useState(algs[0] ?? "");
  const [message, setMessage] = useState("");
  const [mac, setMac] = useState("");
  const generate = useKms<{ Mac?: unknown }>("GenerateMac");
  const verify = useKms<{ MacValid?: boolean }>("VerifyMac", (e) =>
    e.awsName === "KMSInvalidMacException" ? { MacValid: false } : undefined,
  );
  const base = { KeyId: meta.KeyId, Message: { $base64: textToBase64(message) }, MacAlgorithm: alg };
  const error = tooLong(message);
  const verifyError = mac.trim() && !isBase64(mac) ? "The MAC is not base64" : null;
  const out = bytesOf(generate.data?.Mac);
  return (
    <div className="grid gap-4">
      <Field id="kms-mac-message" label="Message">
        <Textarea
          id="kms-mac-message"
          rows={3}
          value={message}
          onChange={(e) => {
            setMessage(e.target.value);
            verify.reset();
          }}
        />
      </Field>
      <Algorithm id="kms-mac-alg" list={algs} value={alg} onChange={setAlg} />
      {error && message && <p className="text-xs text-destructive">{error}</p>}
      <div className="grid gap-4 lg:grid-cols-2">
        <Block title="Generate MAC">
          <Button
            className="justify-self-start"
            disabled={!message || !!error || generate.isPending}
            onClick={() =>
              generate.mutate(base, {
                onSuccess: (r) => {
                  const b = bytesOf(r.Mac);
                  if (b) {
                    setMac(b);
                    verify.reset();
                  }
                },
              })
            }
          >
            {generate.isPending && <Spinner />} Generate MAC
          </Button>
          <Failure error={generate.error} />
          {out && <Output id="kms-mac-out" label="MAC (base64)" value={out} />}
        </Block>
        <Block title="Verify MAC">
          <Field id="kms-mac" label="MAC (base64)">
            <Textarea
              id="kms-mac"
              rows={3}
              className="font-mono text-xs"
              value={mac}
              onChange={(e) => {
                setMac(e.target.value);
                verify.reset();
              }}
            />
          </Field>
          {verifyError && <p className="text-xs text-destructive">{verifyError}</p>}
          <Button
            className="justify-self-start"
            disabled={!message || !!error || !mac.trim() || !!verifyError || verify.isPending}
            onClick={() => verify.mutate({ ...base, Mac: { $base64: cleanBase64(mac) } })}
          >
            {verify.isPending && <Spinner />} Verify MAC
          </Button>
          <Failure error={verify.error} />
          {verify.data && (
            <p role="status">
              {verify.data.MacValid === false ? (
                <Badge variant="destructive">MAC does not match</Badge>
              ) : (
                <Badge variant="success">MAC is valid</Badge>
              )}
            </p>
          )}
        </Block>
      </div>
    </div>
  );
}
