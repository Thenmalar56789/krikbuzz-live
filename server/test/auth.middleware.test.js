import assert from "node:assert/strict";
import test from "node:test";
import jwt from "jsonwebtoken";

import {
  authenticate,
  authenticateOptional,
  authorize
} from "../src/middleware/auth.js";

function createResponse() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    }
  };
}

test("authenticate enforces Bearer JWT and authorize enforces role", () => {
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = "test-secret-key-with-at-least-32-characters";

  try {
    const missingRes = createResponse();
    let nextCalled = false;
    authenticate({ headers: {} }, missingRes, () => { nextCalled = true; });
    assert.equal(missingRes.statusCode, 401);
    assert.equal(nextCalled, false);

    const badRes = createResponse();
    authenticate(
      { headers: { authorization: "Bearer not-a-valid-token" } },
      badRes,
      () => { nextCalled = true; }
    );
    assert.equal(badRes.statusCode, 401);
    assert.equal(nextCalled, false);

    const fanToken = jwt.sign({ id: "u1", role: "fan" }, process.env.JWT_SECRET);
    const fanReq = { headers: { authorization: `Bearer ${fanToken}` } };
    const fanRes = createResponse();
    authenticate(fanReq, fanRes, () => { nextCalled = true; });
    assert.equal(nextCalled, true);
    assert.equal(fanReq.user.role, "fan");

    let adminAllowed = false;
    const forbiddenRes = createResponse();
    authorize("admin")(fanReq, forbiddenRes, () => { adminAllowed = true; });
    assert.equal(adminAllowed, false);
    assert.equal(forbiddenRes.statusCode, 403);

    const adminReq = { user: { id: "a1", role: "admin" } };
    const adminRes = createResponse();
    authorize("admin")(adminReq, adminRes, () => { adminAllowed = true; });
    assert.equal(adminAllowed, true);
  } finally {
    process.env.JWT_SECRET = previousSecret;
  }
});

test("authenticateOptional allows public access when token is absent or stale", () => {
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = "test-secret-key-with-at-least-32-characters";

  try {
    const staleReq = { headers: { authorization: "Bearer stale.invalid.jwt" } };
    let nextCalled = false;
    authenticateOptional(staleReq, createResponse(), () => { nextCalled = true; });
    assert.equal(nextCalled, true);
    assert.equal(staleReq.user, undefined);

    const validToken = jwt.sign({ id: "u2", role: "fan" }, process.env.JWT_SECRET);
    const validReq = { headers: { authorization: `Bearer ${validToken}` } };
    nextCalled = false;
    authenticateOptional(validReq, createResponse(), () => { nextCalled = true; });
    assert.equal(nextCalled, true);
    assert.equal(validReq.user.id, "u2");
  } finally {
    process.env.JWT_SECRET = previousSecret;
  }
});
