import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId, VznMod } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { AsyncResult, Atom } from "effect/reactivity";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { vznModPage } from "../../../state/claudeAgents";
import { usePrimaryEnvironmentId } from "../../../state/environments";
import { buildThreadRouteParams } from "../../../threadRoutes";
import {
  buildModDocument,
  currentModTokens,
  MOD_DATA_KINDS,
  parseModRequest,
  readModStorage,
  writeModStorage,
  type ModRequest,
} from "./modDocument";
import { useStartChat } from "./useStartChat";
import { useVznData, type VznData } from "./useVznData";

const noPage = Atom.make(AsyncResult.initial(true));

function answerGet(data: VznData, what: unknown) {
  const kind = MOD_DATA_KINDS.find((candidate) => candidate === what);
  switch (kind) {
    case "usage":
      return data.usage;
    case "limits":
      return data.limits;
    case "threads":
      return data.threads.map(({ environmentId: _environmentId, ...chat }) => chat);
    case "projects":
      return data.projects;
    case "agents":
      return data.agents;
    default:
      throw new Error(`vzn.get takes one of: ${MOD_DATA_KINDS.join(", ")}.`);
  }
}

/** A panel mod in its sandbox, answering the calls its page makes through `window.vzn`. */
export function ModFrame({ mod }: { readonly mod: VznMod }) {
  const gt = useGT();
  const environmentId = usePrimaryEnvironmentId();
  const page = useAtomValue(
    environmentId === null ? noPage : vznModPage({ environmentId, input: { id: mod.id } }),
  );
  const html = AsyncResult.getOrElse(page, () => null)?.html ?? null;
  const data = useVznData();
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const navigate = useNavigate();
  const startChat = useStartChat();
  const [tokens] = useState(() => currentModTokens());

  const run = async (request: ModRequest): Promise<unknown> => {
    switch (request.method) {
      case "get":
        return answerGet(data, request.params.what);
      case "storage.get":
        return readModStorage(mod.id)[String(request.params.key)] ?? null;
      case "storage.set":
        writeModStorage(mod.id, String(request.params.key), request.params.value ?? null);
        return true;
      case "newChat":
        return startChat(String(request.params.prompt ?? "").slice(0, 20_000));
      case "openChat": {
        const thread = data.threads.find((candidate) => candidate.id === request.params.id);
        if (!thread) return false;
        await navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(
            scopeThreadRef(thread.environmentId as EnvironmentId, thread.id as ThreadId),
          ),
        });
        return true;
      }
    }
  };

  const onMessage = useEffectEvent((event: MessageEvent) => {
    const frame = frameRef.current;
    if (!frame || event.source !== frame.contentWindow) return;
    const request = parseModRequest(event.data);
    if (!request) return;
    const reply = (body: { result?: unknown; error?: string }) =>
      frame.contentWindow?.postMessage({ vznMod: 1, id: request.id, ...body }, "*");
    run(request).then(
      (result) => reply({ result: result ?? null }),
      (error: unknown) => reply({ error: error instanceof Error ? error.message : String(error) }),
    );
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the sandboxed page talks to VZN only through window messages
  useEffect(() => {
    const listener = (event: MessageEvent) => onMessage(event);
    window.addEventListener("message", listener);
    return () => window.removeEventListener("message", listener);
  }, []);

  if (page._tag === "Failure" || (html === null && !page.waiting && page._tag !== "Initial")) {
    return (
      <div className="flex flex-1 items-center justify-center p-8 text-muted-foreground text-sm">
        {gt("{name} has no page to show. Its index.html is missing or over 512 KB.", {
          name: mod.name,
        })}
      </div>
    );
  }
  if (html === null) return <div className="flex-1" />;
  return (
    <iframe
      key={mod.updatedAt ?? mod.id}
      ref={frameRef}
      title={mod.name}
      sandbox="allow-scripts"
      srcDoc={buildModDocument(html, tokens)}
      className="min-h-0 w-full flex-1 border-0 bg-background"
    />
  );
}
