import { PULL_REQUEST_LINE_INDEX } from "./cardTaps.ts";
import { leadReplyText, readLeadReply } from "./leadReader.ts";
import { parsePullRequestLine, pullRequestKey } from "./pullRequestLine.ts";

/**
 * Each pull request a reply's update, done and review cards and its report line name, with the
 * place a tap on it counts by. The chat and the server both use this for the live card.
 */
export function replyPullRequests(
  text: string,
): ReadonlyArray<{ readonly key: string; readonly cardIndex: number }> {
  const reply = readLeadReply(text);
  const cards = reply.parts.flatMap((part) => (part.kind === "card" ? [part.card] : []));
  const named = cards.map((card, cardIndex) => ({
    url: card.type === "update" || card.type === "done" || card.type === "review" ? card.pr : null,
    cardIndex,
  }));
  const line = parsePullRequestLine(leadReplyText(reply));
  if (line !== null) named.push({ url: line.url, cardIndex: PULL_REQUEST_LINE_INDEX });
  return named.flatMap(({ url, cardIndex }) => {
    const key = url == null ? null : pullRequestKey(url);
    return key === null ? [] : [{ key, cardIndex }];
  });
}
