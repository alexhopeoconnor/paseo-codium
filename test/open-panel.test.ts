import type { ReactElement } from "react";
import type { PluginClientContext, PluginFilePanelProps, PluginWorkspaceCommandContext } from "@getpaseo/plugin/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import contribute from "../index.client";
import { clearEditorQueues, editorQueue } from "../client/editor-session";
import type { CompatibleFilePanelContribution } from "../client/host-capabilities";
import { openOrdinaryCodium } from "../client/open-panel";
import type { FileTarget } from "../shared/wire";

// Exercise registered actions without mounting a native UI or a real editor.
vi.mock("../client/file-panel", () => ({ CodiumFilePanel: () => null }));
vi.mock("../client/settings", () => ({ CodiumSettingsScreen: () => null }));
vi.mock("../client/workspace-panel", () => ({ CodiumWorkspacePanel: () => null }));

afterEach(() => { clearEditorQueues(); vi.restoreAllMocks(); });

function fixture() {
  const openPanel = vi.fn();
  const addCommandCenterItem = vi.fn((_item: Parameters<PluginClientContext["addCommandCenterItem"]>[0]) => vi.fn());
  const addFilePanel = vi.fn((_panel: CompatibleFilePanelContribution) => vi.fn());
  const client = {
    openPanel, addCommandCenterItem, addFilePanel,
    addSettingsScreen: vi.fn(() => vi.fn()), addWorkspacePanel: vi.fn(() => vi.fn()),
  } as unknown as PluginClientContext;
  return { client, openPanel, addCommandCenterItem, addFilePanel };
}

function command(f: ReturnType<typeof fixture>, workspaceId: string) {
  const item = f.addCommandCenterItem.mock.calls[0]![0];
  if (!("context" in item) || item.context !== "workspace") throw new Error("Expected the workspace command");
  return item.onSelect({ workspace: { id: workspaceId }, openPanel: vi.fn(() => {
    throw new Error("The deprecated command-context open must not be used");
  }) } as unknown as PluginWorkspaceCommandContext);
}

function preview(f: ReturnType<typeof fixture>, workspaceId: string, navigation?: PluginFilePanelProps["navigation"]) {
  const panel = f.addFilePanel.mock.calls[0]![0];
  const Component = panel.Component as (props: PluginFilePanelProps) => ReactElement<{
    openEditor(target: FileTarget, connectionKey: string): void;
  }>;
  return Component({
    host: { id: "host-a", label: "Host A" }, workspaceId,
    file: { path: "src/main.ts" }, navigation,
  } as PluginFilePanelProps).props;
}

describe("ordinary Codium placement", () => {
  it("uses legacy placement only when workspaceLayout is absent, with an explicit destination and no request id", () => {
    const f = fixture(), activate = vi.fn();
    Object.assign(f.client, { capabilities: { requestBoundPanelPlacement: 1 } });
    openOrdinaryCodium(f.client, "workspace-b", activate);
    expect(f.openPanel.mock.calls).toEqual([["codium", { workspaceId: "workspace-b" }]]);
    // The legacy host owns navigation; no second navigation/open is issued.
    expect(activate).not.toHaveBeenCalled();
  });

  it("preserves method receivers and default native reveal/reuse without params or placement overrides", () => {
    const f = fixture();
    const layout = { open: vi.fn(function (this: unknown, _target: { panelId: string }) {
      expect(this).toBe(layout);
      return { paneId: "existing-side-pane", tabId: "existing-editor" };
    }) };
    const workspaceLayout = vi.fn(function (this: unknown, _id: string) {
      expect(this).toBe(f.client);
      return layout;
    });
    Object.assign(f.client, { workspaceLayout });
    openOrdinaryCodium(f.client, "workspace-b");
    openOrdinaryCodium(f.client, "workspace-b");
    expect(workspaceLayout.mock.calls).toEqual([["workspace-b"], ["workspace-b"]]);
    // No intent:new or placement: the host can reveal the same retained editor
    // in its existing pane. No file target, request capability or credentials
    // are persisted as layout params.
    expect(layout.open.mock.calls).toEqual([[{ panelId: "codium" }], [{ panelId: "codium" }]]);
    expect(f.openPanel).not.toHaveBeenCalled();
  });

  it.each(["lookup", "open"])("propagates a native %s failure once without a legacy retry", (stage) => {
    const f = fixture(), failure = new Error("Workspace unavailable");
    failure.name = "PluginWorkspaceUnavailableError";
    const open = vi.fn(() => { throw failure; });
    const workspaceLayout = vi.fn(() => { if (stage === "lookup") throw failure; return { open }; });
    Object.assign(f.client, { workspaceLayout });
    expect(() => openOrdinaryCodium(f.client, "workspace-b")).toThrow(failure);
    expect(workspaceLayout).toHaveBeenCalledOnce();
    expect(open).toHaveBeenCalledTimes(stage === "open" ? 1 : 0);
    expect(f.openPanel).not.toHaveBeenCalled();
  });

  it.each([false, true])("routes the registered workspace command once (native=%s)", (native) => {
    const f = fixture(), open = vi.fn(), workspaceLayout = vi.fn(() => ({ open }));
    if (native) Object.assign(f.client, { workspaceLayout });
    const dispose = contribute(f.client);
    command(f, "workspace-command");
    if (native) {
      expect(workspaceLayout).toHaveBeenCalledExactlyOnceWith("workspace-command");
      expect(open.mock.calls).toEqual([[{ panelId: "codium" }]]);
      expect(f.openPanel).not.toHaveBeenCalled();
    } else {
      expect(f.openPanel.mock.calls).toEqual([["codium", { workspaceId: "workspace-command" }]]);
    }
    dispose();
  });

  it.each([false, true])("routes preview targets to their original workspace before queue dispatch (native=%s)", (native) => {
    const f = fixture(), order: string[] = [];
    const open = vi.fn(() => { order.push("open"); });
    const workspaceLayout = vi.fn(() => ({ open }));
    if (native) Object.assign(f.client, { workspaceLayout });
    else f.openPanel.mockImplementation(() => { order.push("legacy"); });
    const openWorkspace = vi.fn(() => { order.push("navigate"); });
    const dispose = contribute(f.client);
    const actions = preview(f, "workspace-preview", { openWorkspace, openAgent: vi.fn() });
    const queue = editorQueue("host-a", "workspace-preview");
    queue.subscribe(() => { order.push("dispatch"); });
    const first = { path: "/preview/src/main.ts", line: 4, lineEnd: 8 };
    const second = { path: "/preview/src/other.ts", line: 9 };
    actions.openEditor(first, "connection-a");
    const original = queue.peek()!;
    expect(original).toMatchObject({ target: first, connectionKey: "connection-a" });
    expect(editorQueue("host-a", "workspace-current").peek()).toBeUndefined();
    expect(editorQueue("host-b", "workspace-preview").peek()).toBeUndefined();
    queue.complete(original.requestId, "connection-a", true);
    actions.openEditor(second, "connection-a");
    expect(queue.peek()).toMatchObject({ target: second, connectionKey: "connection-a" });
    expect(queue.peek()!.requestId).not.toBe(original.requestId);
    if (native) {
      expect(order).toEqual(["navigate", "open", "dispatch", "navigate", "open", "dispatch"]);
      expect(openWorkspace.mock.calls).toEqual([
        [{ workspaceId: "workspace-preview", serverId: "host-a" }],
        [{ workspaceId: "workspace-preview", serverId: "host-a" }],
      ]);
      expect(workspaceLayout.mock.calls).toEqual([["workspace-preview"], ["workspace-preview"]]);
      expect(open.mock.calls).toEqual([[{ panelId: "codium" }], [{ panelId: "codium" }]]);
      expect(f.openPanel).not.toHaveBeenCalled();
    } else {
      expect(order).toEqual(["legacy", "dispatch", "legacy", "dispatch"]);
      expect(f.openPanel.mock.calls).toEqual([
        ["codium", { workspaceId: "workspace-preview" }], ["codium", { workspaceId: "workspace-preview" }],
      ]);
      expect(openWorkspace).not.toHaveBeenCalled();
    }
    dispose();
  });

  it("does not queue or send a preview file after native placement fails", () => {
    const f = fixture(), failure = new Error("Placement failed");
    const open = vi.fn(() => { throw failure; });
    Object.assign(f.client, { workspaceLayout: () => ({ open }) });
    const dispose = contribute(f.client), dispatch = vi.fn();
    const actions = preview(f, "workspace-preview", { openWorkspace: vi.fn(), openAgent: vi.fn() });
    const queue = editorQueue("host-a", "workspace-preview");
    queue.subscribe(dispatch);
    expect(() => actions.openEditor({ path: "/preview/file.ts" }, "connection-a")).toThrow(failure);
    expect(open).toHaveBeenCalledOnce();
    expect(f.openPanel).not.toHaveBeenCalled();
    expect(queue.peek()).toBeUndefined();
    expect(dispatch).not.toHaveBeenCalled();
    dispose();
  });

  it("requires native preview navigation and propagates navigation errors without opening or queueing", () => {
    const f = fixture(), open = vi.fn();
    Object.assign(f.client, { workspaceLayout: () => ({ open }) });
    const dispose = contribute(f.client);
    expect(() => preview(f, "workspace-preview").openEditor({ path: "/preview/file.ts" }, "connection-a"))
      .toThrow("Workspace navigation is not available");
    const failure = new Error("Navigation failed"), openWorkspace = vi.fn(() => { throw failure; });
    const actions = preview(f, "workspace-preview", { openWorkspace, openAgent: vi.fn() });
    expect(() => actions.openEditor({ path: "/preview/file.ts" }, "connection-a")).toThrow(failure);
    expect(openWorkspace).toHaveBeenCalledOnce();
    expect(open).not.toHaveBeenCalled();
    expect(f.openPanel).not.toHaveBeenCalled();
    expect(editorQueue("host-a", "workspace-preview").peek()).toBeUndefined();
    dispose();
  });
});
