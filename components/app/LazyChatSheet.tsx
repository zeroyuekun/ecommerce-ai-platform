"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { useIsChatOpen } from "@/lib/store/chat-store-provider";

// The chat (AI SDK, markdown rendering, tool widgets) is ~160 KB of JavaScript
// that most visitors never use. Load it the first time the chat is opened and
// keep it mounted afterwards so the conversation survives closing the sheet.
const ChatSheet = dynamic(
  () => import("@/components/app/ChatSheet").then((m) => m.ChatSheet),
  { ssr: false },
);

export function LazyChatSheet() {
  const isOpen = useIsChatOpen();
  const [hasOpened, setHasOpened] = useState(false);
  if (isOpen && !hasOpened) setHasOpened(true);
  return hasOpened ? <ChatSheet /> : null;
}
