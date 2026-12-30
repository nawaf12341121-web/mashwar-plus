import test from "node:test";
import assert from "node:assert/strict";
import { classifyCandidateWithAI } from "../src/local-classifier.js";

function mockAI(payload, onPrompt = null) {
  return {
    async run(_model, options) {
      if (onPrompt) onPrompt(JSON.parse(options.messages[1].content));
      return {
        choices: [{ message: { content: JSON.stringify(payload) } }],
        usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 }
      };
    }
  };
}

function customerPayload(overrides = {}) {
  return {
    classification: "customer_request",
    confidence: 0.95,
    from_area: null,
    to_area: null,
    from_city: null,
    to_city: null,
    trip_type: "unknown",
    origin_coverage: "unknown",
    origin_city_text: null,
    ...overrides
  };
}

test("a known covered origin neighborhood overrides an AI outside label caused by the destination", async () => {
  const areas = [{ name: "الشعلة", city: "الدمام" }];
  const result = await classifyCandidateWithAI(
    "أحتاج مشوار من حي الشعلة إلى الرياض",
    null,
    areas,
    mockAI(customerPayload({
      from_area: "الشعلة",
      origin_coverage: "outside",
      origin_city_text: "الرياض"
    }))
  );
  assert.equal(result.origin_coverage_status, "covered");
  assert.equal(result.from_city, "الدمام");
});

test("an explicitly named outside origin is rejected as outside coverage", async () => {
  const result = await classifyCandidateWithAI(
    "أحتاج مشوار من الرياض إلى الدمام",
    null,
    [],
    mockAI(customerPayload({
      origin_coverage: "outside",
      origin_city_text: "الرياض"
    }))
  );
  assert.equal(result.origin_coverage_status, "outside");
});

test("a city mentioned without a clear origin route does not trigger outside rejection", async () => {
  const result = await classifyCandidateWithAI(
    "أحتاج سائق في الرياض",
    null,
    [],
    mockAI(customerPayload({
      origin_coverage: "outside",
      origin_city_text: "الرياض"
    }))
  );
  assert.equal(result.origin_coverage_status, "unknown");
});

test("all matching known neighborhoods are supplied to AI, not capped at twenty", async () => {
  const areas = Array.from({ length: 25 }, (_, i) => ({
    name: "حي تجريبي " + (i + 1),
    city: "الدمام"
  }));
  const message = "أحتاج مشوار " + areas.map(area => area.name).join(" ");
  let suppliedAreas = [];
  await classifyCandidateWithAI(
    message,
    null,
    areas,
    mockAI({ classification: "unrelated", confidence: 0.99 }, prompt => {
      suppliedAreas = prompt.relevant_known_areas;
    })
  );
  assert.equal(suppliedAreas.length, 25);
});
