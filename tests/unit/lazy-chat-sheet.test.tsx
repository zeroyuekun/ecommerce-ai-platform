import { act, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

// Stand-in for the dynamically imported ChatSheet: we only test *when* it mounts.
vi.mock("next/dynamic", () => ({
  default: () => () => <div data-testid="chat-sheet" />,
}));

import { LazyChatSheet } from "@/components/app/LazyChatSheet";
import {
  ChatStoreProvider,
  useChatActions,
} from "@/lib/store/chat-store-provider";

let actions: ReturnType<typeof useChatActions>;
function CaptureActions() {
  actions = useChatActions();
  return null;
}

function renderWithStore() {
  return render(
    <ChatStoreProvider>
      <CaptureActions />
      <LazyChatSheet />
    </ChatStoreProvider>,
  );
}

describe("LazyChatSheet", () => {
  it("does not mount the chat until it is first opened", () => {
    renderWithStore();
    expect(screen.queryByTestId("chat-sheet")).toBeNull();
  });

  it("mounts on first open and stays mounted after closing (keeps the conversation)", () => {
    renderWithStore();
    act(() => actions.openChat());
    expect(screen.getByTestId("chat-sheet")).toBeTruthy();
    act(() => actions.closeChat());
    expect(screen.getByTestId("chat-sheet")).toBeTruthy();
  });

  it("mounts when opened with a message (Ask AI for similar)", () => {
    renderWithStore();
    act(() => actions.openChatWithMessage("similar to this sofa"));
    expect(screen.getByTestId("chat-sheet")).toBeTruthy();
  });
});
