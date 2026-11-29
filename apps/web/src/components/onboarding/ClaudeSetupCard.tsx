import type { EnvironmentId, VznClaudeSetupAction, VznClaudeSetupStatus } from "@t3tools/contracts";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { CheckIcon, ChevronDownIcon, ExternalLinkIcon } from "lucide-react";
import { T, useGT, Var } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { readLocalApi } from "../../localApi";
import { cn } from "../../lib/utils";
import { vznClaudeSetup } from "../../state/claudeAgents";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { ClaudeAI } from "../Icons";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Spinner } from "../ui/spinner";

const BUSY = new Set<VznClaudeSetupStatus["phase"]>([
  "checking",
  "installingGit",
  "installingClaude",
  "signingIn",
]);

/** Runs a setup action and keeps the latest status, checking often while a step runs. */
function useClaudeSetup(environmentId: EnvironmentId) {
  const run = useAtomCommand(vznClaudeSetup, { reportFailure: false });
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const [status, setStatus] = useState<VznClaudeSetupStatus | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const lastPhase = useRef<VznClaudeSetupStatus["phase"] | null>(null);

  const send = async (action: VznClaudeSetupAction) => {
    const result = await run({ environmentId, input: { action } });
    if (result._tag === "Success") {
      setActionError(null);
      setStatus(result.value);
      const phase = result.value.phase;
      if (lastPhase.current !== phase && (phase === "done" || phase === "idle")) {
        void refreshProviders({ environmentId, input: {} });
      }
      lastPhase.current = phase;
      return result.value;
    }
    const cause = squashAtomCommandFailure(result);
    setActionError(cause instanceof Error ? cause.message : String(cause));
    return null;
  };
  const busy = status !== null && BUSY.has(status.phase);
  const ready = status !== null && status.installed && status.signedIn;
  // While a step runs, read its progress; otherwise check the computer again, since Claude Code
  // can be installed or signed in from a terminal too. A failure stays up until the user retries.
  const failed = status?.phase === "failed";
  const poll = useEffectEvent(() => void send({ type: busy || failed ? "status" : "check" }));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the installer and Claude's sign-in run on the host, so their progress is polled
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- the first status read is the external sync this effect exists for
    poll();
    const timer =
      (ready || failed) && !busy ? undefined : window.setInterval(poll, busy ? 900 : 15_000);
    window.addEventListener("focus", poll);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", poll);
    };
  }, [busy, ready, failed]);

  return { status, busy, actionError, send };
}

type StepState = "todo" | "active" | "done";

export function ClaudeSetupCard({
  environmentId,
  onReady,
}: {
  readonly environmentId: EnvironmentId;
  readonly onReady?: () => void;
}) {
  const gt = useGT();
  const { status, busy, actionError, send } = useClaudeSetup(environmentId);
  const [showDetails, setShowDetails] = useState(false);
  const [showCode, setShowCode] = useState(false);
  const [code, setCode] = useState("");
  const handleReady = useEffectEvent(() => onReady?.());
  const ready = status !== null && status.installed && status.signedIn;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the page once Claude reports signed in on the host
  useEffect(() => {
    if (ready) handleReady();
  }, [ready]);

  const phase = status?.phase ?? "checking";
  const installStep: StepState =
    status?.installed && !status.needsGit
      ? "done"
      : phase === "installingGit" || phase === "installingClaude"
        ? "active"
        : "todo";
  const signInStep: StepState = ready ? "done" : phase === "signingIn" ? "active" : "todo";
  const doneStep: StepState = ready ? "done" : "todo";

  const openSignInPage = (url: string) => {
    const api = readLocalApi();
    if (api) void api.shell.openExternal(url);
    else window.open(url, "_blank", "noopener");
  };

  const headline = ready
    ? gt("Claude is ready")
    : phase === "installingGit"
      ? gt("Installing Git for Windows…")
      : phase === "installingClaude"
        ? gt("Installing Claude Code…")
        : phase === "signingIn"
          ? gt("Finish signing in in your browser")
          : phase === "failed"
            ? gt("Setup hit a snag")
            : phase === "checking" || status === null
              ? gt("Checking this computer…")
              : status.installed
                ? gt("Sign in to Claude")
                : gt("Let's get Claude ready");

  const subline = ready
    ? status.email
      ? gt("Signed in as {email}.", { email: status.email })
      : gt("Claude Code is installed and signed in.")
    : phase === "installingGit"
      ? gt("Claude Code needs Git on Windows. Windows may ask for permission once.")
      : phase === "installingClaude"
        ? gt("This usually takes a minute or two. No terminal needed.")
        : phase === "signingIn"
          ? gt("A Claude sign-in page opened in your browser. Approve it, then come back here.")
          : phase === "failed"
            ? (status?.error ?? gt("Something went wrong."))
            : status?.installed
              ? gt("Use your Claude account. Your sign-in stays with Claude Code.")
              : gt("VZN runs on Claude Code. We'll install it and sign you in for you.");

  const primary = (() => {
    if (status === null || phase === "checking") return null;
    if (ready) return null;
    if (phase === "failed") {
      return (
        <Button onClick={() => void send({ type: "setUp" })}>
          <T>Try again</T>
        </Button>
      );
    }
    if (busy) {
      return (
        <Button variant="ghost-muted" onClick={() => void send({ type: "cancel" })}>
          <T>Cancel</T>
        </Button>
      );
    }
    return (
      <Button onClick={() => void send({ type: "setUp" })}>
        {status.installed && !status.needsGit ? gt("Sign in with Claude") : gt("Set up Claude")}
      </Button>
    );
  })();

  return (
    <section
      aria-label={gt("Set up Claude")}
      className="relative overflow-hidden rounded-2xl border border-border/70 bg-card px-6 py-6 shadow-xs/5"
    >
      <div className="flex items-start gap-4">
        <div
          className={cn(
            "flex size-11 shrink-0 items-center justify-center rounded-xl border border-border/70 bg-background",
            ready && "border-success/40",
          )}
        >
          {ready ? (
            <CheckIcon className="size-5 text-success-foreground" />
          ) : busy || status === null ? (
            <Spinner size="lg" tone="muted" />
          ) : (
            <ClaudeAI className="size-5" />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold tracking-tight text-foreground">{headline}</h2>
          <p
            className={cn(
              "mt-1 text-sm text-muted-foreground",
              phase === "failed" && "text-destructive-foreground",
            )}
          >
            {subline}
          </p>
        </div>
      </div>

      <ol className="mt-6 grid grid-cols-3 gap-2">
        <SetupStep
          index={1}
          state={installStep}
          label={status?.needsGit ? gt("Install Claude & Git") : gt("Install")}
        />
        <SetupStep index={2} state={signInStep} label={gt("Sign in")} />
        <SetupStep index={3} state={doneStep} label={gt("Done", { $context: "setup finished" })} />
      </ol>

      {phase === "signingIn" ? (
        <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
          {status?.signInUrl ? (
            <Button size="sm" variant="outline" onClick={() => openSignInPage(status.signInUrl!)}>
              <ExternalLinkIcon className="size-3.5" />
              <T>Open sign-in page again</T>
            </Button>
          ) : null}
          <button
            type="button"
            className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            onClick={() => setShowCode((value) => !value)}
          >
            <T>The page shows a code instead?</T>
          </button>
        </div>
      ) : null}
      {phase === "signingIn" && showCode ? (
        <form
          className="mt-3 flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (code.trim() === "") return;
            void send({ type: "submitCode", code }).then(() => setCode(""));
          }}
        >
          <Input
            size="sm"
            value={code}
            autoComplete="off"
            spellCheck={false}
            placeholder={gt("Paste the code from the sign-in page")}
            onChange={(event) => setCode(event.target.value)}
          />
          <Button size="sm" type="submit" disabled={code.trim() === ""}>
            <T>Continue</T>
          </Button>
        </form>
      ) : null}
      {actionError ? (
        <p className="mt-3 text-xs text-destructive-foreground">{actionError}</p>
      ) : null}

      <div className="mt-6 flex items-center justify-between gap-3">
        {status !== null && status.log.length > 0 ? (
          <button
            type="button"
            aria-expanded={showDetails}
            className="group inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
            onClick={() => setShowDetails((value) => !value)}
          >
            <ChevronDownIcon
              className={cn("size-3.5 transition-transform", showDetails && "rotate-180")}
            />
            {showDetails ? gt("Hide details") : gt("Show details")}
          </button>
        ) : (
          <span className="text-xs text-muted-foreground">
            {status?.version ? (
              <T>
                Claude Code <Var>{status.version}</Var>
              </T>
            ) : null}
          </span>
        )}
        {primary}
      </div>
      {showDetails && status !== null ? (
        <pre className="mt-3 max-h-48 overflow-auto rounded-lg border border-border/60 bg-background px-3 py-2 font-mono text-2xs leading-relaxed whitespace-pre-wrap text-muted-foreground">
          {status.log.join("\n")}
        </pre>
      ) : null}
    </section>
  );
}

function SetupStep({
  index,
  state,
  label,
}: {
  readonly index: number;
  readonly state: StepState;
  readonly label: string;
}) {
  return (
    <li className="flex flex-col gap-2">
      <div
        className={cn(
          "h-1 rounded-full bg-border/70",
          state === "done" && "bg-success",
          state === "active" && "bg-primary/70",
        )}
      />
      <div className="flex items-center gap-1.5 text-xs">
        <span
          className={cn(
            "flex size-4 items-center justify-center rounded-full border text-3xs tabular-nums",
            state === "done"
              ? "border-success bg-success text-background"
              : state === "active"
                ? "border-primary text-foreground"
                : "border-border text-muted-foreground",
          )}
        >
          {state === "done" ? <CheckIcon className="size-2.5" /> : index}
        </span>
        <span className={state === "todo" ? "text-muted-foreground" : "text-foreground"}>
          {label}
        </span>
      </div>
    </li>
  );
}
