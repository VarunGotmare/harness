/**
 * Blocks agents really wrote, with ids and home folders made generic, and how each must show. Add
 * one here whenever a chat shows a block badly.
 */
const block = (body: string, name = "vzn-card") => `\`\`\`${name}\n${body}\n\`\`\``;

export const REAL_LEAD_BLOCKS: ReadonlyArray<{
  readonly kind: "card" | "status" | "fallback";
  readonly text: string;
}> = [
  // Showed as raw code: the path is absolute.
  {
    kind: "card",
    text: block(
      '{"type":"screenshots","threadId":"thread:delegated-task:command%3Amcp%3Aone%3Adelegate-task%3Atwo","items":[{"label":"New live card","path":"/Users/someone/.vzn/projects/spaces/app/reports/update-cards/01-hero.png"}]}',
    ),
  },
  // Showed as raw code: five options.
  {
    kind: "card",
    text: block(
      '{"type":"needs_you","threadId":"thread:one","question":"Which cards should go live first?","options":["Pull request","Release","Checks","All three","None yet"]}',
    ),
  },
  // Showed as raw code: a release page in "pr".
  {
    kind: "card",
    text: block(
      '{"type":"done","threadId":"thread:one","result":"v0.5.11 is out.","pr":"https://github.com/o/r/releases/tag/v0.5.11"}',
    ),
  },
  {
    kind: "card",
    text: block(
      '{"type":"report","title":"Update cards design","summary":"Mockups in dark and light, before and after, and every state.","path":"reports/update-cards/update-cards.html"}',
    ),
  },
  {
    kind: "card",
    text: block(
      '{"type":"needs_you","question":"Where should the live card sit? I recommend the newest message.","options":["Newest message","Strip above the message box"]}',
    ),
  },
  {
    kind: "card",
    text: block(
      '{"type":"needs_you","question":"How should #84 (version 0.5.15) be merged?","options":["Bob may use the command line once","I\'ll merge on GitHub"],"link":"https://github.com/o/r/pull/84"}',
    ),
  },
  {
    kind: "card",
    text: block(
      '{"type":"review","threadId":"thread:one","reviewer":"thanos","verdict":"changes","summary":"This chat could still merge outside its Space in two ways. Auto-merge could also include code nobody reviewed.","high":2,"medium":2,"low":2,"pr":"https://github.com/o/r/pull/85"}',
    ),
  },
  {
    kind: "card",
    text: block(
      '{"type":"handoff","items":[{"agent":"bob","task":"Card rules, repair and fallback","threadId":"thread:one"},{"agent":"walter","task":"Live update card design","threadId":"thread:two"}]}',
    ),
  },
  {
    kind: "card",
    text: block(
      '{"type":"screenshots","title":"Button taps","items":[{"label":"Before","path":"reports/card-tap/before.png"},{"label":"After","path":"reports/card-tap/after.png"}]}',
    ),
  },
  {
    kind: "card",
    text: block(
      '{"type":"release","version":"0.5.15","state":"draft","summary":"Draft is up and checked.","changes":["Lower cost per turn"],"link":"https://github.com/o/r/releases"}',
    ),
  },
  {
    kind: "card",
    text: block('{"type":"stat","title":"Today","items":[{"label":"Open PRs","value":"4"}]}'),
  },
  {
    kind: "status",
    text: block(
      '{"summary":"Two things are moving.","threads":[{"threadId":"thread:one","state":"working","note":"card rules"},{"threadId":"thread:two","state":"parked"}]}',
      "vzn-status",
    ),
  },
  { kind: "fallback", text: block("not json") },
];
