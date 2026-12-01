import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { Link } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import { AsyncResult } from "effect/reactivity";
import { SmartphoneIcon, XIcon } from "lucide-react";
import { useContext, useEffect, useState } from "react";

import {
  vznPushStatus,
  vznPushSubscribe,
  vznPushTest,
  vznPushUnsubscribe,
} from "../../../state/claudeAgents";
import { useAtomCommand } from "../../../state/use-atom-command";
import { useWorkEnvironmentId } from "../../../state/workEnvironment";
import { SettingsRow } from "../../settings/settingsLayout";
import { useSearchableSetting } from "../../settings/settingsSearch";
import { Button } from "../../ui/button";
import { Switch } from "../../ui/switch";
import { rememberPhonePushEnabled } from "./PhoneHome";
import { currentPushSubscription, deviceLabel, subscribeToPush, webPushSupport } from "./phonePush";

const errorText = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

/** Web Push from the host to a phone (or any browser) that opened VZN over HTTPS. */
export function PhoneNotificationSettings() {
  const environmentId = useWorkEnvironmentId();
  if (environmentId === null) return null;
  return <PhoneNotificationRow environmentId={environmentId} />;
}

function PhoneNotificationRow({
  environmentId,
}: {
  readonly environmentId: NonNullable<ReturnType<typeof useWorkEnvironmentId>>;
}) {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const registry = useContext(RegistryContext);
  const statusAtom = vznPushStatus({ environmentId, input: {} });
  const statusResult = useAtomValue(statusAtom);
  const status = AsyncResult.getOrElse(statusResult, () => null);
  const statusFailed = AsyncResult.isFailure(statusResult);
  const subscribe = useAtomCommand(vznPushSubscribe, { reportFailure: false });
  const unsubscribe = useAtomCommand(vznPushUnsubscribe, { reportFailure: false });
  const sendTest = useAtomCommand(vznPushTest, { reportFailure: false });
  const support = webPushSupport();
  const [endpoint, setEndpoint] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the browser's push subscription lives in its service worker, outside React
  useEffect(() => {
    void currentPushSubscription().then((subscription) =>
      setEndpoint(subscription?.endpoint ?? null),
    );
  }, []);

  const devices = status?.devices ?? [];
  const enabledHere = endpoint !== null && devices.some((device) => device.endpoint === endpoint);
  const refresh = () => registry.refresh(statusAtom);

  const turnOn = async () => {
    if (!status) return;
    setBusy(true);
    setMessage(null);
    try {
      const subscription = await subscribeToPush(status.publicKey);
      const result = await subscribe({
        environmentId,
        input: { subscription, label: deviceLabel() },
      });
      if (result._tag === "Failure") {
        setMessage(errorText(squashAtomCommandFailure(result)));
      } else {
        setEndpoint(subscription.endpoint);
        rememberPhonePushEnabled(true);
        refresh();
        await sendTest({ environmentId, input: { endpoint: subscription.endpoint } });
      }
    } catch (cause) {
      setMessage(errorText(cause));
    }
    setBusy(false);
  };

  const remove = async (target: string) => {
    setBusy(true);
    setMessage(null);
    if (target === endpoint) {
      const subscription = await currentPushSubscription().catch(() => null);
      await subscription?.unsubscribe().catch(() => false);
      setEndpoint(null);
      rememberPhonePushEnabled(false);
    }
    await unsubscribe({ environmentId, input: { endpoint: target } });
    refresh();
    setBusy(false);
  };

  const description =
    message ??
    (support === "supported" && statusFailed
      ? gt(
          "This computer can't send phone alerts right now. Update VZN on it, then reopen this page.",
        )
      : support === "supported"
        ? gt(
            "Alerts on this device when a thread needs your approval, asks a question, or finishes, even when VZN is closed.",
          )
        : support === "needs-home-screen"
          ? gt(
              "On iPhone, tap Share, then Add to Home Screen. Open VZN from your home screen and turn this on there.",
            )
          : support === "needs-https"
            ? gt(
                "Phone alerts need HTTPS. Turn on Tailscale HTTPS in Sharing & access and open VZN from that address.",
              )
            : gt(
                "Get alerts on your phone when a thread needs you or finishes. Open a pairing link on your phone, add VZN to its home screen, then turn this on there.",
              ));

  return (
    <SettingsRow
      {...searchableSetting("phone-notifications")}
      description={description}
      control={
        support === "supported" ? (
          <Switch
            checked={enabledHere}
            disabled={busy || status === null}
            onCheckedChange={(checked) => {
              if (checked) void turnOn();
              else if (endpoint) void remove(endpoint);
            }}
            aria-label={gt("Phone notifications")}
          />
        ) : support === "unsupported" ? (
          <Button size="sm" variant="outline" render={<Link to="/settings/access" />}>
            <T>Pair a phone</T>
          </Button>
        ) : null
      }
    >
      {devices.length > 0 ? (
        <ul className="mt-2 grid gap-1">
          {devices.map((device) => (
            <li
              key={device.endpoint}
              className="flex min-h-10 items-center gap-2 rounded-lg bg-muted/40 px-3 text-sm"
            >
              <SmartphoneIcon className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">
                {device.label}
                {device.endpoint === endpoint ? (
                  <span className="text-muted-foreground">
                    {" "}
                    <T>(this device)</T>
                  </span>
                ) : null}
              </span>
              {device.endpoint === endpoint ? (
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={busy}
                  onClick={() =>
                    void sendTest({ environmentId, input: { endpoint: device.endpoint } }).then(
                      (result) => {
                        if (result._tag === "Failure") {
                          setMessage(errorText(squashAtomCommandFailure(result)));
                        }
                      },
                    )
                  }
                >
                  <T>Send test</T>
                </Button>
              ) : null}
              <Button
                size="icon-xs"
                variant="ghost"
                disabled={busy}
                aria-label={gt("Stop alerts to {label}", { label: device.label })}
                onClick={() => void remove(device.endpoint)}
              >
                <XIcon />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {devices.length > 1 ? (
        <p className="mt-1 text-muted-foreground text-xs">
          <T>
            <Var>{devices.length}</Var> devices get alerts from this computer.
          </T>
        </p>
      ) : null}
    </SettingsRow>
  );
}
