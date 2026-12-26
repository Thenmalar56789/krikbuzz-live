import express from "express";
import { authenticate } from "../middleware/auth.js";
import {
  deletePushSubscription,
  getVapidPublicKey,
  savePushSubscription
} from "../services/push.service.js";

const router = express.Router();

router.get("/vapid-public-key", (req, res) => {
  try {
    res.json({ publicKey: getVapidPublicKey() });
  } catch (error) {
    res.status(503).json({ error: error.message });
  }
});

router.post("/subscriptions", authenticate, async (req, res) => {
  try {
    await savePushSubscription(req.user.id, req.body?.subscription);
    res.status(201).json({ subscribed: true });
  } catch (error) {
    const status = error.message === "Invalid push subscription" ? 400 : 500;
    if (status === 500) console.error("Push subscription failed:", error.message);
    res.status(status).json({
      error: status === 400 ? error.message : "Could not save push subscription"
    });
  }
});

router.delete("/subscriptions", authenticate, async (req, res) => {
  try {
    const endpoint = req.body?.endpoint;
    if (typeof endpoint !== "string" || !endpoint) {
      return res.status(400).json({ error: "Push endpoint is required" });
    }

    await deletePushSubscription(req.user.id, endpoint);
    res.json({ subscribed: false });
  } catch (error) {
    console.error("Push subscription removal failed:", error.message);
    res.status(500).json({ error: "Could not remove push subscription" });
  }
});

export default router;
