import test from "node:test";
import assert from "node:assert/strict";
import { calculateScore, generateDelivery } from "../src/simulator/cricket.engine.js";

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

test("calculateScore counts wides, no-balls, wickets, legal overs, and run rate accurately", () => {
  const balls = [
    { total_runs: 4, wicket: false, is_legal: true },
    { total_runs: 1, wicket: false, is_legal: false }, // wide
    { total_runs: 0, wicket: true, is_legal: true },
    { total_runs: 1, wicket: false, is_legal: false }, // no-ball
    { total_runs: 6, wicket: false, is_legal: true }
  ];

  assert.deepEqual(calculateScore(balls), {
    runs: 12,
    wickets: 1,
    legalBalls: 3,
    overs: "0.3",
    runRate: 24
  });

  assert.deepEqual(calculateScore([]), {
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    overs: "0.0",
    runRate: 0
  });
});
