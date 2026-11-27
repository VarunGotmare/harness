/** The contract a generated visualizer is written against; the web client runs it in a sandbox. */
const VOICE_VISUALIZER_API = `function draw(ctx, width, height, audio, t, colors, state) { /* your body */ }
- Called about 40 times a second on a transparent canvas along the bottom edge of a dark chat composer.
- ctx: CanvasRenderingContext2D, already scaled so 1 unit = 1 CSS pixel. Clear it yourself each frame.
- width, height: canvas size in CSS pixels (width ~600-1200, height ~60-140). Keep shapes low; the top of the canvas sits behind text.
- audio.bins: Uint8Array(128) of microphone frequency magnitudes 0-255, low to high (speech lives in the first ~50).
- audio.level: overall loudness 0-1. audio.phase: "live" while the person speaks, "thinking" after they stop (draw something calm), "demo" in a settings preview (bins are synthetic).
- t: seconds since start. colors: array of "#rrggbb" strings the person picked (may be empty; then choose your own). state: an object kept between frames for your own variables.`;

export function buildVoiceVisualizerPrompt(description: string, previous?: string) {
  const base = previous
    ? `Change this existing voice visualizer as the request describes.\n\n<current_code>\n${previous}\n</current_code>`
    : "Write a new voice visualizer for a dictation input.";
  return `${base}

<request>
${description}
</request>

The code is the BODY of this JavaScript function (do not write the signature):
${VOICE_VISUALIZER_API}

Rules: plain JavaScript only, no imports, no network, no DOM other than ctx, no timers; it runs in a locked sandbox. Keep it fast (no more than a few thousand draw calls a frame) and make it react visibly to audio.bins and audio.level. Glow and gradients look good on the dark background.

Reply in exactly this format and nothing else:
NAME: <a short name, at most 3 words>
<the function body>`;
}

/** Splits the model's reply into a name and code, dropping stray Markdown fences. */
export function parseVoiceVisualizerReply(reply: string) {
  let text = reply.trim();
  let name = "Custom visualizer";
  const match = /^NAME:\s*(.+)$/im.exec(text);
  if (match) {
    name = match[1]!.trim().slice(0, 40) || name;
    text = text.slice(match.index + match[0].length);
  }
  text = text
    .replace(/^\s*```[a-z]*\s*\n?/i, "")
    .replace(/\n?```\s*$/i, "")
    .trim();
  const signature = /^function\s+draw\s*\([^)]*\)\s*\{([\s\S]*)\}\s*$/.exec(text);
  if (signature) text = signature[1]!.trim();
  return { name, code: text.slice(0, 20_000) };
}
