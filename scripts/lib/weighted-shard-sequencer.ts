// @effect-diagnostics nodeBuiltinImport:off - vitest loads this sequencer from the config,
// outside any Effect runtime, and only needs path.relative.
import * as NodePath from "node:path";

import { BaseSequencer, type TestSpecification } from "vite-plus/test/node";

// Use the recorded median for new files.
const UNRECORDED_FILE_SECONDS = 0.6;

// Splits test files so every shard takes about as long, and each file runs in exactly one shard.
// Weights only decide where a file runs, so a missing or stale one costs time, never a test.
// Refresh them with .github/scripts/shard-weights.cjs.
export function weightedShardSequencer(recordedSeconds: Readonly<Record<string, number>>) {
  return class WeightedShardSequencer extends BaseSequencer {
    override async shard(files: TestSpecification[]) {
      const { index, count } = this.ctx.config.shard ?? { index: 1, count: 1 };
      const weighted = files
        .map((spec) => {
          const key = NodePath.relative(this.ctx.config.root, spec.moduleId).replaceAll("\\", "/");
          return { spec, key, seconds: recordedSeconds[key] ?? UNRECORDED_FILE_SECONDS };
        })
        .toSorted((a, b) => b.seconds - a.seconds || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

      const loads = Array.from({ length: count }, () => 0);
      const picked: TestSpecification[] = [];
      for (const file of weighted) {
        const least = Math.min(...loads);
        const lightest = loads.indexOf(least);
        loads[lightest] = least + file.seconds;
        if (lightest === index - 1) picked.push(file.spec);
      }
      return picked;
    }
  };
}
