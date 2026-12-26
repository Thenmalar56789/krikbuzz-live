import test from "node:test";
import assert from "node:assert/strict";
import {
  bucketForRuns,
  oversFromLegalBalls,
  runRate,
  scorePrediction
} from "../src/services/prediction.util.js";

test("run buckets include both inclusive boundaries", () => {
  assert.equal(bucketForRuns(0), "0-5");
  assert.equal(bucketForRuns(5), "0-5");
  assert.equal(bucketForRuns(6), "6-10");
  assert.equal(bucketForRuns(10), "6-10");
  assert.equal(bucketForRuns(11), "11+");
});

test("prediction scoring awards exact, adjacent, and no-match points", () => {
  assert.equal(scorePrediction("6-10", 8), 10);
  assert.equal(scorePrediction("0-5", 7), 3);
  assert.equal(scorePrediction("0-5", 11), 0);
});

test("over display and run rate use legal balls", () => {
  assert.equal(oversFromLegalBalls(0), "0.0");
  assert.equal(oversFromLegalBalls(8), "1.2");
  assert.equal(runRate(12, 6), 12);
  assert.equal(runRate(12, 0), 0);
});
