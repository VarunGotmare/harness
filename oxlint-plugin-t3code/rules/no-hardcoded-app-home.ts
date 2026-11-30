import { defineRule } from "@oxlint/plugins";
import * as Option from "effect/Option";

import { getPropertyName, unwrapExpression } from "../utils.ts";

const APP_HOME_SEGMENT = /^\.(?:vzn|t3)(?:[/\\]|$)/u;
const PATH_BUILDERS = new Set(["join", "resolve"]);

const message =
  "Do not build the app's home from the user's home directory. A dev or test build would read or write the installed app's data. Use the server's resolved home (vznHomeDirectory, ServerConfig.baseDir, resolveBaseDir).";

// `homedir()`, `os.homedir()`, `HostProcess.HomeDirectory` and `yield* HostProcess.HomeDirectory`.
const isUserHomeExpression = (node: unknown): boolean => {
  const expression = unwrapExpression(node);
  if (Option.isNone(expression)) return false;
  const value = expression.value;
  if (value.type === "YieldExpression" || value.type === "AwaitExpression") {
    return "argument" in value && isUserHomeExpression(value.argument);
  }
  if (value.type === "MemberExpression") {
    return Option.getOrUndefined(getPropertyName(value.property)) === "HomeDirectory";
  }
  if (value.type !== "CallExpression" || value.arguments.length > 0) return false;
  const callee = unwrapExpression(value.callee);
  if (Option.isNone(callee)) return false;
  if (callee.value.type === "Identifier") return callee.value.name === "homedir";
  return (
    callee.value.type === "MemberExpression" &&
    Option.getOrUndefined(getPropertyName(callee.value.property)) === "homedir"
  );
};

const isAppHomeSegment = (node: unknown): boolean => {
  const expression = unwrapExpression(node);
  return (
    Option.isSome(expression) &&
    expression.value.type === "Literal" &&
    typeof expression.value.value === "string" &&
    APP_HOME_SEGMENT.test(expression.value.value)
  );
};

const pathBuilderName = (callee: unknown): string | undefined => {
  const expression = unwrapExpression(callee);
  if (Option.isNone(expression)) return undefined;
  if (expression.value.type === "Identifier") return expression.value.name;
  if (expression.value.type !== "MemberExpression") return undefined;
  return Option.getOrUndefined(getPropertyName(expression.value.property));
};

export default defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow joining the user's home directory with .vzn or .t3 outside the modules that resolve the app's home.",
    },
  },
  createOnce(context) {
    // Names bound to the user's home in this file, like `const home = yield* HostProcess.HomeDirectory`.
    const homeBindings = new Set<string>();

    const isHomeArgument = (node: unknown): boolean => {
      if (isUserHomeExpression(node)) return true;
      const expression = unwrapExpression(node);
      return (
        Option.isSome(expression) &&
        expression.value.type === "Identifier" &&
        homeBindings.has(expression.value.name)
      );
    };

    return {
      before() {
        homeBindings.clear();
      },
      VariableDeclarator(node) {
        if (node.id.type === "Identifier" && isUserHomeExpression(node.init)) {
          homeBindings.add(node.id.name);
        }
      },
      CallExpression(node) {
        const name = pathBuilderName(node.callee);
        if (name === undefined || !PATH_BUILDERS.has(name)) return;
        const [first, ...rest] = node.arguments;
        if (!isHomeArgument(first)) return;
        if (!rest.some(isAppHomeSegment)) return;
        context.report({ node, message });
      },
    };
  },
});
