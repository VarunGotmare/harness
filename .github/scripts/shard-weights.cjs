// Rewrites the test durations that split the server shards, from CI logs:
//   gh run view <run id> --log > run.log
//   node .github/scripts/shard-weights.cjs run.log [more.log ...]
// Use runs where every shard passed. Several runs smooth out slow runners.
const fs = require("node:fs");
const path = require("node:path");

const target = path.resolve(__dirname, "../../apps/server/src/testUtils/shardWeights.json");

const median = (values) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];
const sum = (values) => values.reduce((total, value) => total + value, 0);

// One map of file to seconds per job. Files run one at a time, so the gap since the previous file
// is the whole cost, imports too.
const jobs = [];
for (const log of process.argv.slice(2)) {
  const started = new Map();
  for (const line of fs.readFileSync(log, "utf8").split("\n")) {
    const [job, , text] = line.split("\t");
    if (!text || !job.startsWith("Test server")) continue;
    // gh prints the escape character as "^[".
    const clean = text.replace(/(?:\x1b|\^\[)\[[0-9;]*m/g, "");
    const at = Date.parse(/^\S+Z(?= )/.exec(clean)?.[0] ?? "");
    if (Number.isNaN(at)) continue;
    if (/ RUN {2}/.test(clean)) started.set(job, { at, seconds: new Map() });
    const file = /✓ .*?(\S+\.test\.tsx?) \(\d+ tests?[^)]*\)\s*\d+\s*ms/.exec(clean)?.[1];
    const run = started.get(job);
    if (!file || !run) continue;
    run.seconds.set(file, (at - run.at) / 1000);
    run.at = at;
  }
  jobs.push(...[...started.values()].map((run) => run.seconds));
}

const files = [...new Set(jobs.flatMap((seconds) => [...seconds.keys()]))].toSorted();
if (files.length === 0) throw new Error("No server test files in these logs.");

// GitHub's runners differ in speed by a third or more. Scale each job to a typical runner, so a
// file isn't recorded as slow because it once ran on a slow one.
let speeds = jobs.map(() => 1);
let weights = new Map();
for (let round = 0; round < 5; round += 1) {
  weights = new Map(
    files.map((file) => [
      file,
      median(
        jobs.flatMap((seconds, job) =>
          seconds.has(file) ? [seconds.get(file) / speeds[job]] : [],
        ),
      ),
    ]),
  );
  speeds = jobs.map(
    (seconds) => sum([...seconds.values()]) / sum([...seconds.keys()].map((f) => weights.get(f))),
  );
}

const rounded = Object.fromEntries(
  files.map((file) => [file, Math.max(0.1, Math.round(weights.get(file) * 10) / 10)]),
);
fs.writeFileSync(target, `${JSON.stringify(rounded, null, 2)}\n`);
console.log(`${files.length} files. Runner speeds: ${speeds.map((s) => s.toFixed(2)).join(" ")}`);
