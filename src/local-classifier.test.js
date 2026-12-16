import test from "node:test";
import assert from "node:assert/strict";
import { classifyCandidateLocal } from "./local-classifier.js";

const khobarAreas = [{ name: "العزيزية", city: "الخبر" }];
const duplicatedAreas = [
  { name: "العزيزية", city: "الدمام" },
  { name: "العزيزية", city: "الخبر" }
];

test("accepts the requested Aziziyah to Al Rashid trip and assigns Al Khobar", () => {
  const result = classifyCandidateLocal("ابي مشوار من العزيزية الى الراشد", null, khobarAreas);
  assert.equal(result.is_clear_customer_request, true);
  assert.equal(result.from_city, "الخبر");
  assert.equal(result.from_area, "العزيزية");
  assert.equal(result.to_area, "الراشد");
});

test("keeps Aziziyah mapped to Al Khobar if duplicate Dammam data exists", () => {
  const result = classifyCandidateLocal("أبي مشوار من العزيزيه إلى الراشد", null, duplicatedAreas);
  assert.equal(result.is_clear_customer_request, true);
  assert.equal(result.from_city, "الخبر");
});

test("keeps the confirmed mapping if the area lookup is temporarily empty", () => {
  const result = classifyCandidateLocal("ابي مشوار من العزيزية الى الراشد", null, []);
  assert.equal(result.is_clear_customer_request, true);
  assert.equal(result.from_city, "الخبر");
});

test("rejects a request with no confirmed origin", () => {
  const result = classifyCandidateLocal("ابي مشوار الى الراشد", null, khobarAreas);
  assert.equal(result.is_clear_customer_request, false);
});

test("rejects a captain service advertisement", () => {
  const result = classifyCandidateLocal("متوفر سواق خاص ومشاوير", null, khobarAreas);
  assert.equal(result.is_clear_customer_request, false);
});
