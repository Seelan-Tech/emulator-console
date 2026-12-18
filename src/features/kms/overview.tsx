"use client";
import { useState } from "react";

import { CopyButton, Spinner } from "@/components/common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useMutateOp, useOp } from "@/lib/aws-client";
import { timeAgo } from "@/lib/utils";

import type { KeyMeta } from "./keys";
import {
  canRotate,
  dateOf,
  MAX_ROTATION_DAYS,
  MIN_ROTATION_DAYS,
  specLabel,
  stateLabel,
  stateVariant,
  usageLabel,
  validateRotationDays,
} from "./logic";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-sm break-words">{children}</dd>
    </div>
  );
}

// What the key is, and the few things that change it in place. An AWS managed key is shown, not changed.
export function OverviewTab({ meta, readOnly }: { meta: KeyMeta; readOnly: boolean }) {
  const state = meta.KeyState;
  const switchable = !readOnly && (state === "Enabled" || state === "Disabled");
  const enable = useMutateOp("kms", "EnableKey");
  const disable = useMutateOp("kms", "DisableKey");
  const algorithms = [
    ["Encryption algorithms", meta.EncryptionAlgorithms],
    ["Signing algorithms", meta.SigningAlgorithms],
    ["MAC algorithms", meta.MacAlgorithms],
  ] as const;
  return (
    <div className="grid gap-6">
      <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
        <Field label="Key ID">
          <span className="flex items-center gap-1 font-mono text-xs">
            {meta.KeyId}
            <CopyButton value={meta.KeyId} label="Copy key ID" />
          </span>
        </Field>
        <Field label="State">
          <Badge variant={stateVariant(state)}>{stateLabel(state)}</Badge>
        </Field>
        <Field label="Type">{specLabel(meta.KeySpec)}</Field>
        <Field label="Used to">{usageLabel(meta.KeyUsage)}</Field>
        <Field label="Managed by">{meta.KeyManager === "AWS" ? "AWS" : "You"}</Field>
        <Field label="Created">{timeAgo(meta.CreationDate)}</Field>
        {algorithms.map(([label, list]) =>
          list?.length ? (
            <Field key={label} label={label}>
              <span className="font-mono text-xs">{list.join(", ")}</span>
            </Field>
          ) : null,
        )}
      </dl>
      {readOnly && (
        <p className="text-sm text-muted-foreground">
          {meta.KeyManager === "AWS"
            ? "AWS creates and manages this key for a service. It can be looked at, not changed."
            : "A key that is pending deletion cannot be changed until the deletion is cancelled."}
        </p>
      )}
      {switchable && (
        <div className="flex flex-wrap items-center gap-3">
          {state === "Enabled" ? (
            <Button
              variant="outline"
              disabled={disable.isPending}
              onClick={() => disable.mutate({ KeyId: meta.KeyId })}
            >
              {disable.isPending && <Spinner />} Disable key
            </Button>
          ) : (
            <Button disabled={enable.isPending} onClick={() => enable.mutate({ KeyId: meta.KeyId })}>
              {enable.isPending && <Spinner />} Enable key
            </Button>
          )}
          <span className="text-xs text-muted-foreground">
            {state === "Enabled"
              ? "A disabled key cannot encrypt, decrypt or sign until it is enabled again."
              : "This key is disabled: it cannot be used until it is enabled."}
          </span>
        </div>
      )}
      {!readOnly && <DescriptionForm meta={meta} />}
      {!readOnly && canRotate(meta) && state === "Enabled" && <Rotation meta={meta} />}
    </div>
  );
}

function DescriptionForm({ meta }: { meta: KeyMeta }) {
  const update = useMutateOp("kms", "UpdateKeyDescription");
  const [draft, setDraft] = useState<string | null>(null);
  const current = meta.Description ?? "";
  const text = draft ?? current;
  return (
    <form
      className="grid gap-1.5 sm:max-w-xl"
      onSubmit={(e) => {
        e.preventDefault();
        update.mutate({ KeyId: meta.KeyId, Description: text }, { onSuccess: () => setDraft(null) });
      }}
    >
      <Label htmlFor="kms-description">Description</Label>
      <div className="flex gap-2">
        <Input id="kms-description" value={text} onChange={(e) => setDraft(e.target.value)} />
        <Button disabled={text === current || update.isPending}>{update.isPending && <Spinner />} Save</Button>
      </div>
    </form>
  );
}

function Rotation({ meta }: { meta: KeyMeta }) {
  const status = useOp<{ KeyRotationEnabled?: boolean; RotationPeriodInDays?: number; NextRotationDate?: string }>(
    "kms",
    "GetKeyRotationStatus",
    { KeyId: meta.KeyId },
    { retry: false },
  );
  const enable = useMutateOp("kms", "EnableKeyRotation");
  const disable = useMutateOp("kms", "DisableKeyRotation");
  const [days, setDays] = useState("365");
  const on = !!status.data?.KeyRotationEnabled;
  const error = !on ? validateRotationDays(days) : null;
  const busy = enable.isPending || disable.isPending || status.isLoading;
  return (
    <section aria-labelledby="kms-rotation" className="grid gap-2">
      <h2 id="kms-rotation" className="text-sm font-medium">
        Automatic rotation
      </h2>
      <div className="flex flex-wrap items-center gap-3">
        <Switch
          aria-label="Rotate this key automatically"
          checked={on}
          disabled={busy || (!on && !!error)}
          onCheckedChange={(v) =>
            v
              ? enable.mutate({ KeyId: meta.KeyId, RotationPeriodInDays: Number(days) })
              : disable.mutate({ KeyId: meta.KeyId })
          }
        />
        <span className="text-sm">{on ? "On" : "Off"}</span>
        <Label htmlFor="kms-rotation-days" className="ml-2 text-sm font-normal">
          Every
        </Label>
        <Input
          id="kms-rotation-days"
          className="w-24"
          inputMode="numeric"
          value={on ? String(status.data?.RotationPeriodInDays ?? days) : days}
          disabled={on}
          onChange={(e) => setDays(e.target.value)}
          aria-invalid={!!error}
        />
        <span className="text-sm text-muted-foreground">days</span>
      </div>
      {error ? (
        <p className="text-xs text-destructive">{error}</p>
      ) : on ? (
        <p className="text-xs text-muted-foreground">Next rotation on {dateOf(status.data?.NextRotationDate)}.</p>
      ) : (
        <p className="text-xs text-muted-foreground">
          Between {MIN_ROTATION_DAYS} and {MAX_ROTATION_DAYS} days. Turn it off to change the period.
        </p>
      )}
    </section>
  );
}
