// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";

import { parseSync } from "vite-plus";

/**
 * For tests: loads modules of this package with a counter added to every function, loop and string
 * search. The count is the same on every machine and every run, unlike a time.
 */
export interface OperationCounter {
  readonly count: (work: () => unknown) => number;
  readonly load: (file: string) => Record<string, (...args: ReadonlyArray<unknown>) => unknown>;
}

interface Node {
  readonly type: string;
  readonly start: number;
  readonly end: number;
  readonly [key: string]: unknown;
}
const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && "type" in value && "start" in value;

const FUNCTIONS = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);
const LOOPS = new Set([
  "ForStatement",
  "ForOfStatement",
  "ForInStatement",
  "WhileStatement",
  "DoWhileStatement",
]);
const SEARCHES = new Set(
  "exec test replace replaceAll search match split indexOf lastIndexOf includes join trim trimStart trimEnd repeat".split(
    " ",
  ),
);
const LONG = 2_000;

/**
 * Throws for a pattern that can go back over a long text: one with a part of any length that more
 * has to follow, unless it is the only such part and the pattern starts at the start of the text.
 */
export function checkPattern({ source }: RegExp) {
  const plain = source.replace(/\\(?:[pu]\{[^}]*\}|.)|\[(?:\\.|[^\]\\])*\]/g, "c");
  const open = [...plain.matchAll(/[*+]|\{\d+,\}/g)];
  if (open.length === 0 || (open.length === 1 && plain.startsWith("^"))) return;
  for (const match of open) {
    const rest = plain.slice(match.index + match[0].length);
    if (!/^\)*(?:$|\|)/.test(rest)) throw new Error(`/${source}/ can be slow on a long text`);
  }
}

/** What one search reads of its text. */
function searchCost(target: unknown, name: string, args: ReadonlyArray<unknown>, result: unknown) {
  if (target instanceof RegExp) {
    const text = String(args[0]);
    if (text.length > LONG) checkPattern(target);
    if (Array.isArray(result)) {
      const found = (result as RegExpExecArray).index + String(result[0]).length;
      return found;
    }
    return result === true || target.source.startsWith("^") ? 1 : text.length;
  }
  if (typeof target === "string") {
    if (target.length > LONG && args[0] instanceof RegExp) checkPattern(args[0]);
    if (name === "repeat") return String(result).length;
    if (name.startsWith("trim")) return target.length - String(result).length;
    if (name === "indexOf" || name === "search") {
      const from = typeof args[1] === "number" ? args[1] : 0;
      return (result === -1 ? target.length : Number(result)) - from;
    }
    return target.length;
  }
  if (Array.isArray(target)) return name === "join" ? String(result).length : target.length;
  return 0;
}

export function operationCounter(
  real: Readonly<Record<string, Readonly<Record<string, unknown>>>>,
): OperationCounter {
  let total = 0;
  const call = (target: unknown, name: string, args: ReadonlyArray<unknown>) => {
    const before = target instanceof RegExp && target.global ? target.lastIndex : 0;
    const method = (target as Record<string, (...values: ReadonlyArray<unknown>) => unknown>)[name];
    const result = Reflect.apply(method!, target, args);
    total += 1 + Math.max(0, searchCost(target, name, args, result) - before);
    return result;
  };
  const step = () => {
    total += 1;
  };
  const loaded = new Map<string, ReturnType<OperationCounter["load"]>>();

  const load: OperationCounter["load"] = (file) => {
    const known = loaded.get(file);
    if (known !== undefined) return known;
    const code = NodeModule.stripTypeScriptTypes(
      NodeFS.readFileSync(new URL(file, import.meta.url), "utf8"),
    );
    const program = parseSync(file.replace(/\.ts$/, ".js"), code).program as unknown as Node;
    const exported: string[] = [];
    const childrenOf = (node: Node) =>
      Object.values(node)
        .flatMap((value) =>
          Array.isArray(value) ? value.filter(isNode) : isNode(value) ? [value] : [],
        )
        .sort((a, b) => a.start - b.start);
    /** A part of the source with its counters, from `start` to `end`. */
    const between = (node: Node, start: number, end: number) => {
      let text = "";
      let at = start;
      for (const child of childrenOf(node)) {
        // A shorthand property has its name as both key and value.
        if (child.start < at || child.end > end) continue;
        text += code.slice(at, child.start) + write(child);
        at = child.end;
      }
      return text + code.slice(at, end);
    };
    const write = (node: Node): string => {
      const { body, callee, declaration } = node;
      // What follows `?.` must stay in its chain.
      if (node.type === "ChainExpression") return code.slice(node.start, node.end);
      if (node.type === "ImportDeclaration") {
        const { value } = node.source as { readonly value: string };
        const names = (node.specifiers as ReadonlyArray<Node>).map((each) => {
          const { name } = each.local as { readonly name: string };
          if (each.type === "ImportNamespaceSpecifier") return `...${name}`;
          const imported = (each.imported as { readonly name: string }).name;
          return imported === name ? name : `${imported}: ${name}`;
        });
        return `const { ${names.join(", ")} } = load(${JSON.stringify(value)});`;
      }
      if (node.type === "ExportNamedDeclaration" && isNode(declaration)) {
        const named = isNode(declaration.id)
          ? [declaration]
          : (declaration.declarations as ReadonlyArray<Node>);
        exported.push(...named.map(({ id }) => (id as { readonly name: string }).name));
        return write(declaration);
      }
      if ((FUNCTIONS.has(node.type) || LOOPS.has(node.type)) && isNode(body)) {
        const head = between(node, node.start, body.start);
        const inner = write(body);
        const tail = between(node, body.end, node.end);
        if (body.type === "BlockStatement") return `${head}{ step();${inner.slice(1)}${tail}`;
        return LOOPS.has(node.type)
          ? `${head}{ step(); ${inner} }${tail}`
          : // The body of an arrow function may be in parentheses.
            `${head}(step(), ${inner})${tail}`;
      }
      if (
        node.type === "CallExpression" &&
        node.optional === false &&
        isNode(callee) &&
        callee.type === "MemberExpression" &&
        callee.computed === false &&
        callee.optional === false &&
        isNode(callee.object) &&
        isNode(callee.property) &&
        SEARCHES.has(String(callee.property.name))
      ) {
        const args = (node.arguments as ReadonlyArray<Node>).map(write);
        return `call(${write(callee.object)}, ${JSON.stringify(callee.property.name)}, [${args.join(", ")}])`;
      }
      return between(node, node.start, node.end);
    };
    const out = write(program);
    // This package's own source.
    const run = new Function(
      "step",
      "call",
      "load",
      `"use strict";\n${out}\nreturn { ${exported.join(", ")} };`,
    ) as (...args: ReadonlyArray<unknown>) => ReturnType<OperationCounter["load"]>;
    const module = run(step, call, (name: string) => real[name] ?? load(name));
    loaded.set(file, module);
    return module;
  };
  return {
    load,
    count: (work) => {
      total = 0;
      work();
      return total;
    },
  };
}
