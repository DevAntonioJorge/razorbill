import { defineRule, type ESTree } from "vite-plus/lint/plugins";

const EFFECT_HOOKS = new Set(["useEffect", "useLayoutEffect", "useInsertionEffect"]);
const EFFECT_HOOK_TEXT = /use(?:Layout|Insertion)?Effect/;

const isEffectHookCall = (node: ESTree.CallExpression): boolean => {
  const { callee } = node;
  if (callee.type === "Identifier") return EFFECT_HOOKS.has(callee.name);
  if (
    callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.property.type === "Identifier"
  ) {
    return EFFECT_HOOKS.has(callee.property.name);
  }
  return false;
};

const MESSAGE =
  "Reconsider before keeping this React effect. " +
  "If it derives a value from props or state, compute it during render. " +
  "If it reacts to a user action, run it in that handler. " +
  "If it reads an external source, use Zustand or useSyncExternalStore. " +
  "If it truly synchronizes with an external system (CodeMirror 6, DOM listener, timer, native bridge), " +
  "state what it syncs on the line above: " +
  "`// oxlint-disable-next-line razorbill/no-unreasoned-state-sync -- <what it syncs with and why>`.";

export default defineRule({
  meta: {
    type: "suggestion",
    docs: {
      description: "Require every React effect hook to state which external system it syncs with.",
    },
  },
  create(context) {
    if (!EFFECT_HOOK_TEXT.test(context.sourceCode.text)) {
      return {};
    }
    return {
      CallExpression(node) {
        if (!isEffectHookCall(node)) return;
        context.report({
          node,
          message: MESSAGE,
        });
      },
    };
  },
});
