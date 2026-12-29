// AI geographic-scope regression checks using a deterministic mocked model response.
// Run from the repository root:
// node --experimental-default-type=module scripts/test-ai-geographic-scope.mjs
import { classifyCandidateWithAI } from "../src/local-classifier.js";

const cases = [
  {
    name: "outside origin to inside destination is out of scope",
    message: "مطلوب مشوار من الرياض إلى الدمام بكرة",
    model: { classification: "customer_request", confidence: 0.98, from_area: "الرياض", to_area: "الدمام", from_city: "الرياض", to_city: "الدمام", trip_type: "between_cities" },
    expected: false
  },
  {
    name: "inside origin to outside destination remains in scope",
    message: "مطلوب مشوار من الدمام إلى الرياض بكرة",
    model: { classification: "customer_request", confidence: 0.98, from_area: "الدمام", to_area: "الرياض", from_city: "الدمام", to_city: "الرياض", trip_type: "between_cities" },
    expected: true
  },
  {
    name: "both cities outside are out of scope",
    message: "أحتاج سواق من جدة إلى أبها",
    model: { classification: "customer_request", confidence: 0.98, from_area: "جدة", to_area: "أبها", from_city: "جدة", to_city: "أبها", trip_type: "between_cities" },
    expected: false
  },
  {
    name: "missing origin is not guessed or rejected by geography",
    message: "أحتاج سواق يوصلني للدمام بشكل يومي",
    model: { classification: "customer_request", confidence: 0.95, from_area: null, to_area: "الدمام", from_city: null, to_city: "الدمام", trip_type: "daily" },
    expected: true
  }
];

const failures = [];
for (const item of cases) {
  const ai = {
    async run() {
      return {
        choices: [{ message: { content: JSON.stringify(item.model) } }],
        usage: { prompt_tokens: 20, completion_tokens: 30, total_tokens: 50 }
      };
    }
  };
  const result = await classifyCandidateWithAI(item.message, null, [], ai);
  const actual = result?.is_within_scope;
  if (actual !== item.expected || result?.ai_classification !== "customer_request") {
    failures.push({ name: item.name, expected: item.expected, actual, result });
  }
}
console.log(JSON.stringify({ passed: cases.length - failures.length, total: cases.length, failures }, null, 2));
if (failures.length) process.exitCode = 1;
