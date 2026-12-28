import { RazorbillApp, type VaultStore } from "@razorbill/ui";

export interface WebAppProps {
  readonly store: VaultStore;
}

const copyWikilink = (wikilink: string): void => {
  if (typeof navigator !== "undefined" && navigator.clipboard) {
    void navigator.clipboard.writeText(wikilink).catch(() => undefined);
  }
};

export const WebApp = ({ store }: WebAppProps) => (
  <RazorbillApp
    store={store}
    platform="desktop"
    needsOnboarding={false}
    onCopyWikilink={copyWikilink}
  />
);
