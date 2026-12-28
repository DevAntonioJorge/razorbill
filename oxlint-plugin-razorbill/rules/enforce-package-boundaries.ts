import { defineRule, type ESTree } from "vite-plus/lint/plugins";

const FORBIDDEN_PREFIXES = [
  "node:",
  "bun:",
  "electron",
  "@capacitor/",
  "react-dom",
  "@codemirror/",
  "@razorbill/editor",
  "@razorbill/ui",
  "@razorbill/desktop",
  "@razorbill/mobile",
  "@razorbill/sync-server",
];

const FORBIDDEN_EXACT = new Set(["bun", "react", "codemirror", "fs", "path", "crypto", "os"]);

const isProtocolFile = (filename: string): boolean =>
  filename.replaceAll("\\", "/").includes("/packages/protocol/src/");

const isForbiddenImport = (source: string, isProtocol: boolean): boolean => {
  if (FORBIDDEN_EXACT.has(source)) return true;
  if (FORBIDDEN_PREFIXES.some((prefix) => source === prefix || source.startsWith(prefix))) {
    return true;
  }
  if (isProtocol && (source === "@razorbill/core" || source.startsWith("@razorbill/core/"))) {
    return true;
  }
  return false;
};

export default defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Keep packages/protocol and packages/core free of Node, Bun, Electron, Capacitor, React, and DOM/editor imports.",
    },
  },
  create(context) {
    const isProtocol = isProtocolFile(context.filename);
    const layer = isProtocol ? "packages/protocol" : "packages/core";

    const checkSource = (node: ESTree.Node, source: string) => {
      if (!isForbiddenImport(source, isProtocol)) return;
      context.report({
        node,
        message: `Boundary violation: ${layer} must not import "${source}". Pass platform capabilities through explicit adapters (FileSystemAdapter, MetaStore, SyncTransport, Clock).`,
      });
    };

    return {
      ImportDeclaration(node) {
        checkSource(node.source, node.source.value);
      },
      ExportNamedDeclaration(node) {
        if (node.source) {
          checkSource(node.source, node.source.value);
        }
      },
      ExportAllDeclaration(node) {
        checkSource(node.source, node.source.value);
      },
      ImportExpression(node) {
        if (node.source.type === "Literal" && typeof node.source.value === "string") {
          checkSource(node.source, node.source.value);
        }
      },
    };
  },
});
