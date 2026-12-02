import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { ThreadId } from "@t3tools/contracts";
import { RELEASE_STEP_IDS, type ReleaseCard } from "@t3tools/shared/leadCards";
import { pullRequestKey } from "@t3tools/shared/pullRequestLine";
import { visibleThreadPullRequests } from "@t3tools/shared/threadPullRequests";
import { useGT } from "gt-react";
import { use } from "react";

import { useQuietThreadShell } from "../../state/entities";
import { useEnvironmentPresentation } from "../../state/presentation";
import { TimelineRowCtx } from "../chat/timelineRowContext";
import { linkChecks, releaseSteps, type ReleaseStepState } from "./liveCardState";
import { useUpdateIndex } from "./UpdateIndexContext";
import { linkKey } from "./updateIndex";
import { CardSteps, checksCounts, useChecksText } from "./VznCardSteps";

/**
 * A release's steps, as the agent reported them. Checks alone follows the pull request, when one
 * is linked, and says so: those are not checks on the release build itself.
 */
export function VznReleaseSteps({ card }: { readonly card: ReleaseCard }) {
  const gt = useGT();
  const ctx = use(TimelineRowCtx);
  const context = useUpdateIndex();
  const checksText = useChecksText();
  const { presentation } = useEnvironmentPresentation(ctx.activeThreadEnvironmentId ?? null);
  const key = card.pr === undefined ? null : pullRequestKey(card.pr);
  const anchorId = key === null ? undefined : context?.index.anchors.get(key);
  const anchor = useQuietThreadShell(
    anchorId === undefined
      ? null
      : scopeThreadRef(ctx.activeThreadEnvironmentId, ThreadId.make(anchorId)),
  );
  const link =
    visibleThreadPullRequests(anchor?.pullRequests ?? []).find(
      (candidate) => linkKey(candidate) === key,
    ) ?? null;
  const stale = presentation?.connection.phase !== "connected";
  const live = linkChecks(link);
  const steps = releaseSteps(card, RELEASE_STEP_IDS, live);
  if (steps.length === 0) return null;
  const names = {
    notes: gt("Notes", { $context: "a step of a release" }),
    checks: gt("Checks", { $context: "a step of a release" }),
    draft: gt("Draft", { $context: "a step of a release" }),
    identity: gt("Identity", { $context: "a step of a release" }),
    publish: gt("Publish", { $context: "a step of a release" }),
  };
  const stateText = (step: ReleaseStepState) => {
    switch (step.status) {
      case "said":
        return gt("Reported done");
      case "bad":
        return gt("Failed", { $context: "a step of a release" });
      case "now":
        return gt("Now", { $context: "a step of a release" });
      default:
        return card.state === "failed"
          ? gt("Stopped", { $context: "a step of a release" })
          : gt("Not yet", { $context: "a step that has not started" });
    }
  };
  const detail = (step: ReleaseStepState) => {
    if (step.live !== null) {
      const text = checksText(step.live);
      return stale ? gt("{text}, at last read", { text }) : text;
    }
    if (step.notReported) return gt("Not reported");
    return step.note ?? stateText(step);
  };
  const current =
    card.state === "published"
      ? undefined
      : (steps.find((step) => step.status === "bad") ??
        steps.find((step) => step.status === "now") ??
        steps.find((step) => step.status === "todo"));
  return (
    <div data-release-steps="">
      <CardSteps
        steps={steps.map((step) => ({
          id: step.id,
          label: names[step.id],
          status: step.live !== null && stale ? "todo" : step.status,
          detail: detail(step),
          spoken:
            step.live === null && !step.notReported && step.note !== null
              ? stateText(step)
              : undefined,
          counts: step.live === null || stale ? null : checksCounts(step.live),
          current: step === current,
        }))}
      />
      <p className="mt-1.5 text-muted-foreground text-xs">
        {link === null || !steps.some((step) => step.live !== null)
          ? gt("Steps reported by the agent")
          : gt("Steps reported by the agent · Checks live from #{number}", {
              number: link.number,
            })}
      </p>
    </div>
  );
}
