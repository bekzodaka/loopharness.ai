import { allTools, executeTool } from "./tools.js";

export const MODEL = process.env.LOOPHARNESS_MODEL || "claude-opus-5";
const MAX_TURNS = 40;

/**
 * Run one agent turn: an agentic tool loop that continues until the model
 * stops calling tools. Returns { text, messages } where text is the final
 * assistant text and messages is the updated conversation history.
 *
 * opts:
 *   client   — authenticated Anthropic client
 *   system   — system prompt string
 *   messages — conversation history (mutated in place)
 *   ctx      — tool execution context ({ loopId, driveLoop })
 *   onText   — optional callback for streamed text deltas
 */
export async function runAgentTurn({ client, system, messages, ctx = {}, onText }) {
  let finalText = "";

  for (let turn = 0; turn < MAX_TURNS; turn++) {
    const stream = client.messages.stream({
      model: MODEL,
      max_tokens: 64000,
      thinking: { type: "adaptive" },
      system,
      tools: allTools(),
      messages,
    });
    if (onText) stream.on("text", onText);
    const response = await stream.finalMessage();

    // Server-side tool hit its iteration limit — resume where it left off.
    if (response.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: response.content });
      continue;
    }

    const toolUses = response.content.filter((b) => b.type === "tool_use");
    finalText = response.content
      .filter((b) => b.type === "text")
      .map((b) => b.text)
      .join("");

    messages.push({ role: "assistant", content: response.content });
    if (toolUses.length === 0) break;

    const results = [];
    for (const tu of toolUses) {
      if (onText) onText(`\n⟳ ${tu.name}(${summarizeInput(tu.input)})\n`);
      try {
        const output = await executeTool(tu.name, tu.input, ctx);
        results.push({ type: "tool_result", tool_use_id: tu.id, content: String(output) });
      } catch (err) {
        results.push({ type: "tool_result", tool_use_id: tu.id, content: `Error: ${err.message}`, is_error: true });
      }
    }
    messages.push({ role: "user", content: results });
  }

  return { text: finalText, messages };
}

function summarizeInput(input) {
  const s = JSON.stringify(input);
  return s.length > 120 ? s.slice(0, 120) + "…" : s;
}
