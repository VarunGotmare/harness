// Rewrites the test durations that split the server and web shards, from CI logs:
//   gh run view <run id> --log > run.log
//   node .github/scripts/shard-weights.cjs run.log [more.log ...]
// Use runs where every shard passed. Several runs smooth out slow runners.
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const SUITES = {
  server: "apps/server/src/testUtils/shardWeights.json",
  web: "apps/web/test/shardWeights.json",
};
// Web files run in parallel, so their log lines don't show import time. These are typical costs.
const webOverhead = (file) => (file.includes(".browser.test.") ? 4 : 1.5);

const samples = { server: new Map(), web: new Map() };
for (const log of process.argv.slice(2)) {
  // Server files run one at a time: the gap since the previous file is the whole cost, imports too.
  const previous = new Map();
  for (const line of fs.readFileSync(log, "utf8").split("\n")) {
    const [job, , text] = line.split("\t");
    const suite = /^Test (server|web)/.exec(job)?.[1];
    if (!suite || !text) continue;
    // gh prints the escape character as "^[".
    const clean = text.replace(/(?:\x1b|\^\[)\[[0-9;]*m/g, "");
    const stamp = /^\S+Z /.exec(clean)?.[0];
    if (!stamp) continue;
    const at = Date.parse(stamp.trim());
    if (/ RUN {2}/.test(clean)) previous.set(job, at);
    const match = /✓ .*?(\S+\.test\.tsx?) \(\d+ tests?[^)]*\)\s*(\d+)\s*ms/.exec(clean);
    if (!match) continue;
    const [, file, ms] = match;
    const seconds =
      suite === "web"
        ? Number(ms) / 1000 + webOverhead(file)
        : (at - (previous.get(job) ?? at)) / 1000;
    previous.set(job, at);
    samples[suite].set(file, [...(samples[suite].get(file) ?? []), seconds]);
  }
}

for (const [suite, target] of Object.entries(SUITES)) {
  if (samples[suite].size === 0) throw new Error(`No ${suite} test files in these logs.`);
  const weights = {};
  for (const [file, values] of [...samples[suite]].toSorted(([a], [b]) => (a < b ? -1 : 1))) {
    const sorted = values.toSorted((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    weights[file] = Math.max(0.1, Math.round(median * 10) / 10);
  }
  fs.writeFileSync(path.join(root, target), `${JSON.stringify(weights, null, 2)}\n`);
  console.log(`${target}: ${Object.keys(weights).length} files`);
}
