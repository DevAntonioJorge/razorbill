import { defineRule } from "vite-plus/lint/plugins";

const TEST_ROOTS = new Set(["test", "it", "describe"]);
const RESTRICTED_METHODS = new Set(["skip", "only"]);

export default defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow unreasoned .skip/.only and explicit per-test timeouts.",
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        const { callee, arguments: args } = node;
        if (
          callee.type === "MemberExpression" &&
          !callee.computed &&
          callee.object.type === "Identifier" &&
          TEST_ROOTS.has(callee.object.name) &&
          callee.property.type === "Identifier" &&
          RESTRICTED_METHODS.has(callee.property.name)
        ) {
          context.report({
            node,
            message: `Avoid ${callee.object.name}.${callee.property.name} without a documented reason.`,
          });
          return;
        }
        if (
          callee.type === "Identifier" &&
          (callee.name === "it" || callee.name === "test") &&
          args.length >= 3 &&
          args[2]?.type === "Literal" &&
          typeof args[2].value === "number"
        ) {
          context.report({
            node: args[2],
            message:
              "Avoid custom per-test timeouts; keep tests fast and deterministic with fake timers or in-memory adapters.",
          });
        }
      },
    };
  },
});
