import { definePlugin } from "vite-plus/lint/plugins";

import enforcePackageBoundaries from "./rules/enforce-package-boundaries.ts";
import noRealTimeWaitInTests from "./rules/no-real-time-wait-in-tests.ts";
import noTestTimeoutOrUnreasonedSkip from "./rules/no-test-timeout-or-unreasoned-skip.ts";
import noUnreasonedStateSync from "./rules/no-unreasoned-state-sync.ts";
import requireSuppressionReason from "./rules/require-suppression-reason.ts";

export default definePlugin({
  meta: {
    name: "razorbill",
  },
  rules: {
    "enforce-package-boundaries": enforcePackageBoundaries,
    "no-real-time-wait-in-tests": noRealTimeWaitInTests,
    "no-test-timeout-or-unreasoned-skip": noTestTimeoutOrUnreasonedSkip,
    "no-unreasoned-state-sync": noUnreasonedStateSync,
    "require-suppression-reason": requireSuppressionReason,
  },
});
