import type { ClaudeMcpServer } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { Button } from "../../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../ui/dialog";
import { Input } from "../../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { Switch } from "../../ui/switch";
import { Textarea } from "../../ui/textarea";
import { Toggle, ToggleGroup } from "../../ui/toggle-group";
import {
  configFromDraft,
  draftFromConfig,
  optionFields,
  type OptionField,
  type ServerDraft,
} from "./pluginsModel";

function Field({
  label,
  hint,
  children,
}: {
  readonly label: string;
  readonly hint?: string | undefined;
  readonly children: React.ReactNode;
}) {
  return (
    <label className="grid gap-1.5 text-sm">
      <span className="font-medium">{label}</span>
      {children}
      {hint ? <span className="text-muted-foreground text-xs">{hint}</span> : null}
    </label>
  );
}

function OptionInput({
  field,
  value,
  onChange,
}: {
  readonly field: OptionField;
  readonly value: unknown;
  readonly onChange: (value: unknown) => void;
}) {
  if (field.kind === "boolean") {
    return (
      <Switch
        aria-label={field.title}
        checked={value === true || value === "true"}
        onCheckedChange={(checked) => onChange(checked)}
      />
    );
  }
  if (field.choices.length > 0) {
    return (
      <Select
        value={typeof value === "string" ? value : null}
        onValueChange={(next) => onChange(next)}
      >
        <SelectTrigger size="sm" aria-label={field.title}>
          <SelectValue />
        </SelectTrigger>
        <SelectPopup alignItemWithTrigger={false}>
          {field.choices.map((choice) => (
            <SelectItem key={choice} value={choice}>
              {choice}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    );
  }
  return (
    <Input
      aria-label={field.title}
      type={field.sensitive ? "password" : field.kind === "number" ? "number" : "text"}
      value={value === undefined || value === null ? "" : String(value)}
      placeholder={field.defaultValue}
      onChange={(event) =>
        onChange(
          field.kind === "number" && event.target.value !== ""
            ? Number(event.target.value)
            : event.target.value,
        )
      }
    />
  );
}

/** A form for a plugin's or a Claude app extension's options, built from their own schema. */
export function OptionsDialog({
  title,
  description,
  schema,
  values,
  onSave,
  onClose,
}: {
  readonly title: string;
  readonly description: string;
  readonly schema: Record<string, unknown>;
  readonly values: Record<string, unknown>;
  readonly onSave: (values: Record<string, unknown>) => Promise<boolean>;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const fields = optionFields(schema);
  const [draft, setDraft] = useState<Record<string, unknown>>(values);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    const saved = await onSave(draft);
    setBusy(false);
    if (saved) onClose();
  };
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="grid gap-4">
            {fields.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                <T>This one has no settings.</T>
              </p>
            ) : (
              fields.map((field) => (
                <Field key={field.key} label={field.title} hint={field.description}>
                  <OptionInput
                    field={field}
                    value={draft[field.key]}
                    onChange={(value) => setDraft({ ...draft, [field.key]: value })}
                  />
                </Field>
              ))
            )}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            <T>Cancel</T>
          </Button>
          <Button disabled={busy || fields.length === 0} onClick={() => void save()}>
            {gt("Save")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/** Adds or edits an MCP server with fields for its command or URL, keeping any other keys. */
export function ServerDialog({
  server,
  where,
  onSave,
  onClose,
}: {
  readonly server: ClaudeMcpServer | null;
  readonly where: string;
  readonly onSave: (name: string, config: Record<string, unknown>) => Promise<boolean>;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState<ServerDraft>(() =>
    draftFromConfig(server?.name ?? "", server?.config ?? {}),
  );
  const [busy, setBusy] = useState(false);
  const edit = (patch: Partial<ServerDraft>) => setDraft({ ...draft, ...patch });
  const remote = draft.transport !== "stdio";
  const ready =
    /^[\w.-]{1,64}$/.test(draft.name) &&
    (remote ? draft.url.trim() !== "" : draft.command.trim() !== "");
  const save = async () => {
    setBusy(true);
    const saved = await onSave(draft.name.trim(), configFromDraft(draft, server?.config ?? {}));
    setBusy(false);
    if (saved) onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {server ? gt("Edit {name}", { name: server.name }) : gt("Add an MCP server")}
          </DialogTitle>
          <DialogDescription>{where}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="grid gap-4">
            <Field label={gt("Name")} hint={gt("Letters, digits, dots, dashes and underscores.")}>
              <Input
                aria-label={gt("Name")}
                value={draft.name}
                placeholder="github"
                onChange={(event) => edit({ name: event.target.value })}
                autoFocus={!server}
              />
            </Field>
            <ToggleGroup
              aria-label={gt("How it connects")}
              value={[draft.transport]}
              onValueChange={(value) => {
                const next = value[0] as ServerDraft["transport"] | undefined;
                if (next) edit({ transport: next });
              }}
              variant="segmented"
            >
              <Toggle value="stdio">{gt("Command")}</Toggle>
              <Toggle value="http">{gt("HTTP")}</Toggle>
              <Toggle value="sse">{gt("SSE")}</Toggle>
            </ToggleGroup>
            {remote ? (
              <>
                <Field label={gt("URL")}>
                  <Input
                    aria-label={gt("URL")}
                    value={draft.url}
                    placeholder="https://mcp.example.com/mcp"
                    onChange={(event) => edit({ url: event.target.value })}
                  />
                </Field>
                <Field
                  label={gt("Headers")}
                  hint={gt("One per line, like Authorization: Bearer …")}
                >
                  <Textarea
                    aria-label={gt("Headers")}
                    value={draft.headers}
                    onChange={(event) => edit({ headers: event.target.value })}
                  />
                </Field>
              </>
            ) : (
              <>
                <Field label={gt("Command")}>
                  <Input
                    aria-label={gt("Command")}
                    value={draft.command}
                    placeholder="npx"
                    onChange={(event) => edit({ command: event.target.value })}
                  />
                </Field>
                <Field label={gt("Arguments")} hint={gt("One per line.")}>
                  <Textarea
                    aria-label={gt("Arguments")}
                    value={draft.args}
                    placeholder={"-y\n@modelcontextprotocol/server-github"}
                    onChange={(event) => edit({ args: event.target.value })}
                  />
                </Field>
              </>
            )}
            <Field label={gt("Environment variables")} hint={gt("One per line, like API_KEY=…")}>
              <Textarea
                aria-label={gt("Environment variables")}
                value={draft.env}
                onChange={(event) => edit({ env: event.target.value })}
              />
            </Field>
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            <T>Cancel</T>
          </Button>
          <Button disabled={!ready || busy} onClick={() => void save()}>
            {gt("Save")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
