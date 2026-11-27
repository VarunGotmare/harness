// Sessions started by an app, such as a project thread or a relay from another session, wrap
// the person's words in markup: attachments as `@"path"`, context blocks, then an envelope.
const LEADING_ATTACHMENTS = /^(?:\s*@"[^"]*")+/;
const CONTEXT_BLOCKS =
  /<(session-context|system-note|system-reminder|untrusted-uploads|remote-control-device-report)(?:\s[^>]*)?>[\s\S]*?<\/\1>/g;
const ENVELOPE_START =
  /^\s*<(?:wake|project|coordinator-relay|relay|session-context|system-note|cross-session-message)[\s>]/;
const PARTS = [
  /<message(?=\s)[^>]*\strigger="true"[^>]*>([\s\S]*?)<\/message>/,
  /<message(?:\s[^>]*)?>([\s\S]*?)<\/message>/,
  /<cited(?:\s[^>]*)?>([\s\S]*?)<\/cited>/,
  /<note>([\s\S]*?)<\/note>/,
];
const ENTITIES: Record<string, string> = { "&lt;": "<", "&gt;": ">", "&quot;": '"', "&amp;": "&" };

/**
 * The person's words inside an app's prompt envelope, or null when the text is not one.
 * Relays from another session that quote no one give that session's note.
 */
export function unwrapAppPrompt(text: string): string | null {
  const afterAttachments = text.replace(LEADING_ATTACHMENTS, "");
  if (afterAttachments === text && !ENVELOPE_START.test(text)) return null;
  const body = afterAttachments.replace(CONTEXT_BLOCKS, " ");
  if (!ENVELOPE_START.test(afterAttachments) && body.trim() === afterAttachments.trim()) {
    return afterAttachments.trim();
  }
  const part = PARTS.map((pattern) => pattern.exec(body)?.[1]?.trim()).find(
    (candidate) => candidate !== undefined && candidate.length > 0,
  );
  return (part ?? body.replace(/<\/?[A-Za-z][\w-]*(?:\s[^>]*)?\/?>/g, " "))
    .replace(/&(?:lt|gt|quot|amp);/g, (entity) => ENTITIES[entity] ?? entity)
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}
