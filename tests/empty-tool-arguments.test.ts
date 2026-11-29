import assert from "node:assert/strict";
import { test } from "node:test";
import { createAgent } from "../src/agent.js";
import { createProvider } from "../src/llm/client.js";
import type { ProviderTurn, ResolvedModelConfig } from "../src/llm/types.js";
import type { ToolDefinition } from "../src/tools/registry.js";
import { createTestToolRegistry } from "./fixtures/registry.js";
import { anthropicFrame, openAiDone, openAiFrame, startMockProvider } from "./fixtures/mock-provider.js";

// Some proxies (new-api gateways) stream an empty argument string for a tool without parameters:
// `partial_json: ""` on Anthropic, `arguments: ""` on Chat Completions. Such a call means "no arguments".

const tools: ToolDefinition[] = [{ name: "list_skills", description: "List skills", inputSchema: { type: "object", properties: {} } }];
const user = [{ role: "user" as const, content: "list skills" }];
const config = (method: ResolvedModelConfig["method"], baseUrl: string): ResolvedModelConfig => ({
  agentName: "fixture", provider: method === "anthropic-messages" ? "anthropic" : "openai", method, model: "fixture-model", baseUrl, apiKey: "fixture-key", maxOutputTokens: 128,
});

function anthropicFrames(deltas: string[], stopReason = "tool_use") {
  return [
    anthropicFrame("message_start", { message: { id: "msg", type: "message", role: "assistant", content: [], model: "fixture-model", stop_reason: null, stop_sequence: null, usage: { input_tokens: 2, output_tokens: 0 } } }),
    anthropicFrame("content_block_start", { index: 0, content_block: { type: "tool_use", id: "toolu_1", name: "list_skills", input: {} } }),
    ...deltas.map((partial) => anthropicFrame("content_block_delta", { index: 0, delta: { type: "input_json_delta", partial_json: partial } })),
    anthropicFrame("content_block_stop", { index: 0 }),
    anthropicFrame("message_delta", { delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: 1 } }),
    anthropicFrame("message_stop", {}),
  ];
}

function chatFrames(parts: string[], finish = "tool_calls") {
  return [
    openAiFrame({ tool_calls: [{ index: 0, id: "toolu_1", type: "function", function: { name: "list_skills", arguments: parts[0] ?? "" } }] }),
    ...parts.slice(1).map((part) => openAiFrame({ tool_calls: [{ index: 0, type: "function", function: { arguments: part } }] })),
    openAiFrame({}, finish),
    openAiDone,
  ];
}

const responsesEvent = (type: string, value: Record<string, unknown>) => `event: ${type}\ndata: ${JSON.stringify({ type, sequence_number: 1, ...value })}\n\n`;
function responsesFrames(call: Record<string, unknown>, truncated = false) {
  const item = { id: "fc_1", type: "function_call", call_id: "call_1", name: "list_skills", status: truncated ? "incomplete" : "completed", ...call };
  const base = { id: "resp_fixture", object: "response", model: "fixture-model", output: [item], usage: { input_tokens: 2, output_tokens: 1 } };
  return [truncated
    ? responsesEvent("response.incomplete", { response: { ...base, status: "incomplete", incomplete_details: { reason: "max_output_tokens" } } })
    : responsesEvent("response.completed", { response: { ...base, status: "completed" } }),
  "data: [DONE]\n\n"];
}

async function turn(method: ResolvedModelConfig["method"], frames: string[]): Promise<ProviderTurn> {
  const fixture = await startMockProvider([{ frames }]);
  try { return await createProvider(config(method, fixture.url)).generate({ system: "tiny", messages: user, tools, timeoutMs: 2000 }); }
  finally { await fixture.close(); }
}

const cases: Array<{ method: ResolvedModelConfig["method"]; frames: (raw: string[], truncated?: boolean) => string[] }> = [
  { method: "anthropic-messages", frames: (raw, truncated) => anthropicFrames(raw, truncated ? "max_tokens" : "tool_use") },
  { method: "openai-chat-completions", frames: (raw, truncated) => chatFrames(raw, truncated ? "length" : "tool_calls") },
  { method: "openai-responses", frames: (raw, truncated) => responsesFrames({ arguments: raw.join("") }, truncated) },
];

for (const { method, frames } of cases) {
  test(`${method}: an empty or whitespace-only argument string runs the tool with no arguments`, async () => {
    for (const raw of [[""], ["", ""], [" \n"]]) {
      const result = await turn(method, frames(raw));
      assert.equal(result.toolCalls.length, 1);
      assert.deepEqual(result.toolCalls[0]?.arguments, {}, `${JSON.stringify(raw)} is no arguments`);
      assert.equal(result.toolCalls[0]?.argumentError, undefined, `${JSON.stringify(raw)} is not an argument error`);
    }
  });

  test(`${method}: malformed, non-object and cut-off arguments still return argument errors`, async () => {
    const malformed = await turn(method, frames(['{"command":']));
    assert.match(malformed.toolCalls[0]?.argumentError ?? "", /invalid JSON/);
    for (const raw of ["[]", "1"]) {
      const scalar = await turn(method, frames([raw]));
      assert.match(scalar.toolCalls[0]?.argumentError ?? "", /must be an object/, `${raw} is not an object`);
    }
    const cut = await turn(method, frames([""], true));
    assert.match(cut.toolCalls[0]?.argumentError ?? "", /cut off at the output token limit/, "an empty buffer at the output limit may be cut arguments");
  });
}

test("Responses: a function call without an arguments field is an argument error, not a failed turn", async () => {
  const result = await turn("openai-responses", responsesFrames({}));
  assert.match(result.toolCalls[0]?.argumentError ?? "", /invalid JSON/);
});

test("Chat Completions replays an empty argument string unchanged", async () => {
  const fixture = await startMockProvider([{ frames: chatFrames(["", ""]) }, { frames: [openAiFrame({ content: "ok" }, "stop"), openAiDone] }]);
  try {
    const adapter = createProvider(config("openai-chat-completions", fixture.url));
    const first = await adapter.generate({ system: "tiny", messages: user, tools, timeoutMs: 2000 });
    await adapter.generate({ system: "tiny", messages: [...user,
      { role: "assistant", text: first.text, toolCalls: first.toolCalls, opaque: first.opaque },
      { role: "tool", callId: "toolu_1", name: "list_skills", result: { isError: false, content: [{ type: "text", text: "none" }] } },
    ], tools, timeoutMs: 2000 });
    const messages = (fixture.requests[1]?.body as { messages: Array<{ role: string; tool_calls?: Array<{ function: { arguments: string } }> }> }).messages;
    assert.equal(messages.find((message) => message.role === "assistant")?.tool_calls?.[0]?.function.arguments, "");
  } finally { await fixture.close(); }
});

test("a zero-argument tool streamed with an empty Anthropic delta runs once and the run needs no retry", async () => {
  const fixture = await startMockProvider([
    { frames: anthropicFrames([""]) },
    { frames: [
      anthropicFrame("message_start", { message: { id: "msg2", type: "message", role: "assistant", content: [], model: "fixture-model", stop_reason: null, stop_sequence: null, usage: { input_tokens: 2, output_tokens: 0 } } }),
      anthropicFrame("content_block_start", { index: 0, content_block: { type: "text", text: "" } }),
      anthropicFrame("content_block_delta", { index: 0, delta: { type: "text_delta", text: "skills listed" } }),
      anthropicFrame("content_block_stop", { index: 0 }),
      anthropicFrame("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 2 } }),
      anthropicFrame("message_stop", {}),
    ] },
  ]);
  let executed = 0;
  const registry = createTestToolRegistry();
  registry.register({ name: "list_skills", description: "List skills", inputSchema: { type: "object", properties: {}, additionalProperties: false },
    handler: async () => { executed++; return { isError: false, content: [{ type: "text", text: "configure-raw" }] }; } });
  const agent = createAgent({ provider: createProvider(config("anthropic-messages", fixture.url)), system: "tiny", registry, autoApprove: true });
  try {
    const result = await agent.run("call list_skills");
    assert.equal(result.status, "completed");
    assert.equal(result.text, "skills listed");
    assert.equal(executed, 1);
    assert.equal(fixture.requests.length, 2, "one tool turn and one answer, no retry");
    const tool = agent.transcript.find((message) => message.role === "tool");
    assert.equal(tool?.role === "tool" ? tool.result.isError : undefined, false);
  } finally { await agent.close(); await fixture.close(); }
});
