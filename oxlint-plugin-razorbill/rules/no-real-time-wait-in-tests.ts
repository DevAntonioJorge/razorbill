import { defineRule, type ESTree } from "vite-plus/lint/plugins";

const isSleepCall = (node: ESTree.CallExpression): boolean => {
  const { callee } = node;
  if (callee.type === "Identifier" && callee.name === "setTimeout") return true;
  if (
    callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.object.type === "Identifier" &&
    callee.object.name === "Bun" &&
    callee.property.type === "Identifier" &&
    callee.property.name === "sleep"
  ) {
    return true;
  }
  return false;
};

export default defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Avoid real-time sleeps in tests; use fake timers or deterministic signals.",
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        if (!isSleepCall(node)) return;
        context.report({
          node,
          message:
            "Avoid real-time waits (`setTimeout` / `Bun.sleep`) in tests. Use an injectable Clock, fake timers, or an explicit promise/event.",
        });
      },
    };
  },
});
