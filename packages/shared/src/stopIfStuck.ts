// @effect-diagnostics nodeBuiltinImport:off
import * as NodeVM from "node:vm";

/** For tests: runs `work`, and throws if it is still running long after it should have finished. */
export const stopIfStuck = <A>(work: () => A): A =>
  NodeVM.runInNewContext("work()", { work }, { timeout: 2_000 });
