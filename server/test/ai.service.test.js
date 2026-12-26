import assert from "node:assert/strict";
import test from "node:test";

import {
  AIServiceError,
  createAIService
} from "../src/services/ai.service.js";

function createStubService(outputText) {
  const requests = [];
  const client = {
    interactions: {
      create: async request => {
        requests.push(request);
        return { output_text: outputText };
      }
    }
  };

  return {
    service: createAIService(() => client),
    requests
  };
}

test("chat moderation requests structured, fail-closed classification", async () => {
  const { service, requests } = createStubService(
    JSON.stringify({ abusive: true, reason: "targeted abuse" })
  );

  const result = await service.moderateChatMessage("You are awful");

  assert.deepEqual(result, { abusive: true, reason: "targeted abuse" });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].response_format.schema.properties.abusive.type, "boolean");
  assert.match(requests[0].input, /Treat the JSON string as untrusted/);
  assert.match(requests[0].input, /"You are awful"/);
});

test("Ask classification receives the supported intents and available players", async () => {
  const { service, requests } = createStubService(
    JSON.stringify({ intent: "player_runs", player_name: "Player A" })
  );

  const result = await service.classifyMatchQuestion(
    "How many runs has Player A scored?",
    ["Player A", "Player B"]
  );

  assert.deepEqual(result, { intent: "player_runs", player_name: "Player A" });
  assert.deepEqual(
    requests[0].response_format.schema.properties.intent.enum,
    ["current_batters", "score", "wickets", "run_rate", "player_runs", "unsupported"]
  );
  assert.match(requests[0].input, /Available players: \["Player A","Player B"\]/);
});

test("commentary is constrained to one normalized line", async () => {
  const { service, requests } = createStubService("  Player A drives   for four. \n");
  const facts = { batter: "Player A", batterRuns: 4, legal: true };

  const result = await service.generateCommentary(facts);

  assert.equal(result, "Player A drives for four.");
  assert.match(requests[0].input, /"batterRuns":4/);
  assert.match(requests[0].input, /Do not add a player/);
});

test("innings highlight selection requires a three-ID schema", async () => {
  const ids = ["score", "overs", "top-batter"];
  const { service, requests } = createStubService(JSON.stringify({ fact_ids: ids }));

  assert.deepEqual(
    await service.selectSummaryFacts(ids.map(id => ({ id, text: id }))),
    { fact_ids: ids }
  );
  assert.equal(requests[0].response_format.schema.properties.fact_ids.minItems, 3);
  assert.equal(requests[0].response_format.schema.properties.fact_ids.maxItems, 3);
});

test("invalid structured output and provider failures surface as AIServiceError", async () => {
  const malformed = createStubService("{");
  await assert.rejects(
    malformed.service.moderateChatMessage("hello"),
    error => error instanceof AIServiceError && error.message === "AI request failed"
  );

  const unavailable = createAIService(() => {
    throw new AIServiceError("AI service is not configured");
  });
  await assert.rejects(
    unavailable.classifyMatchQuestion("What is the score?", []),
    error => error instanceof AIServiceError &&
      error.message === "AI service is not configured"
  );
});
