import test from "node:test";
import assert from "node:assert/strict";
import { generateDelivery } from "../src/simulator/cricket.engine.js";

test("delivery generator distinguishes legal, illegal, and wicket balls", () => {
  const originalRandom = Math.random;

  try {
    Math.random = () => 0.01;
    assert.deepEqual(generateDelivery(), {
      runs: 0,
      extras: 1,
      extraType: "wide",
      wicket: false,
      wicketType: null,
      legal: false
    });

    Math.random = () => 0.05;
    assert.deepEqual(generateDelivery(), {
      runs: 0,
      extras: 1,
      extraType: "no_ball",
      wicket: false,
      wicketType: null,
      legal: false
    });

    Math.random = () => 0.08;
    assert.deepEqual(generateDelivery(), {
      runs: 0,
      extras: 0,
      extraType: null,
      wicket: true,
      wicketType: "bowled",
      legal: true
    });

    Math.random = () => 0.5;
    assert.deepEqual(generateDelivery(), {
      runs: 2,
      extras: 0,
      extraType: null,
      wicket: false,
      wicketType: null,
      legal: true
    });
  } finally {
    Math.random = originalRandom;
  }
});
