// @effect-diagnostics nodeBuiltinImport:off
import * as NodeInspector from "node:inspector";

/**
 * For tests: counts how often each block of this package's code runs, which unlike its time is the
 * same on any machine. Only code loaded after this is created is counted.
 */
export class OperationCounter {
  private readonly session = new NodeInspector.Session();

  constructor() {
    this.session.connect();
    this.session.post("Profiler.enable");
    this.session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });
  }

  count(work: () => unknown): number {
    this.take();
    work();
    return this.take();
  }

  private take(): number {
    let total = 0;
    this.session.post("Profiler.takePreciseCoverage", (error, coverage) => {
      if (error) throw error;
      for (const script of coverage.result) {
        if (!script.url.includes("/packages/shared/src/")) continue;
        for (const { ranges } of script.functions) for (const { count } of ranges) total += count;
      }
    });
    return total;
  }

  [Symbol.dispose]() {
    this.session.disconnect();
  }
}
