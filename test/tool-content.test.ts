import { test } from "node:test";
import assert from "node:assert/strict";
import type { Message, ToolResultMessage } from "@mariozechner/pi-ai";
import type { OpenAIMessage } from "headroom-ai";
import { piToOpenAI, openAIToPi } from "../src/format-bridge.ts";

function conversation(): Message[] {
  return [
    { role: "user", content: "read a.go", timestamp: 0 },
    {
      role: "assistant",
      content: [{ type: "toolCall", id: "call_a", name: "read", arguments: { path: "a.go" } }],
      api: "openai-completions",
      provider: "zai",
      model: "glm-5.4",
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: "toolUse",
      timestamp: 1,
    },
    {
      role: "toolResult",
      toolCallId: "call_a",
      toolName: "read",
      content: [{ type: "text", text: "package a\n".repeat(200) }],
      isError: false,
      timestamp: 2,
    },
  ];
}

function withToolContent(messages: OpenAIMessage[], content: OpenAIMessage["content"]): OpenAIMessage[] {
  return messages.map((m) => (m.role === "tool" ? ({ ...m, content } as OpenAIMessage) : m));
}

test("string tool content is kept as a single text block", () => {
  const original = conversation();
  const restored = openAIToPi(withToolContent(piToOpenAI(original), "[compressed]"), original);

  assert.deepEqual((restored[2] as ToolResultMessage).content, [{ type: "text", text: "[compressed]" }]);
});

test("tool content returned as parts is flattened to its text parts", () => {
  const original = conversation();
  const parts = [
    { type: "text", text: "[comp" },
    { type: "media", data: "x" },
    { type: "text", text: "ressed]" },
  ] as unknown as OpenAIMessage["content"];
  const restored = openAIToPi(withToolContent(piToOpenAI(original), parts), original);

  assert.deepEqual((restored[2] as ToolResultMessage).content, [{ type: "text", text: "[compressed]" }]);
});
