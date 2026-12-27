import type { PluginClientContext } from "@getpaseo/plugin/client";
import { openPanelOptions, readHostCapabilities } from "./host-capabilities";

// The pinned 0.16.1 SDK predates workspaceLayout. Describe only the native
// operation used here, without importing newer SDK exports at runtime.
interface CompatibleWorkspaceLayout {
  open(target: { panelId: string }): unknown;
}
type WorkspaceLayoutClient = PluginClientContext & {
  workspaceLayout?(workspaceId: string): CompatibleWorkspaceLayout;
};

/** Ordinary opens only; confirmed opens keep the host's request-bound route. */
export function openOrdinaryCodium(
  client: PluginClientContext, workspaceId: string, activateWorkspace?: () => void,
): void {
  const workspaceLayout = (client as WorkspaceLayoutClient).workspaceLayout;
  if (typeof workspaceLayout === "function") {
    const layout = workspaceLayout.call(client, workspaceId);
    // Native layout commands do not navigate. A preview can outlive the active
    // workspace; establish its destination before opening or queueing a file.
    activateWorkspace?.();
    // Default reveal reuses the existing editor with host-owned placement.
    // Never retry a native failure through the legacy route.
    layout.open({ panelId: "codium" });
    return;
  }
  // Older admitted hosts navigate as part of their legacy open operation.
  client.openPanel("codium", openPanelOptions(readHostCapabilities(client), workspaceId));
}
