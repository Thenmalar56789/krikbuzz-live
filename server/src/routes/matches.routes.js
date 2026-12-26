import express from "express";
import {
  getMatches,
  getBalls,
  simulateBall
} from "../services/match.service.js";
import {
  answerMatchQuestion,
  createChatMessage,
  createPrediction,
  getBallCommentary,
  getChatMessages,
  getInningsSummaries,
  getLeaderboard,
  getPredictionHistory
} from "../services/fan.service.js";
import { getScorecard } from "../services/scorecard.service.js";
import { ServiceError } from "../services/service-error.js";
import {
  authenticate,
  authenticateOptional,
  authorize
} from "../middleware/auth.js";

const router = express.Router();

function sendRouteError(res, error, fallback) {
  if (error instanceof ServiceError) {
    return res.status(error.status).json({ error: error.message });
  }

  console.error(`${fallback}:`, error.message);
  return res.status(500).json({ error: fallback });
}

export function createChatMessageHandler(createMessage = createChatMessage) {
  return async (req, res) => {
    try {
      const message = await createMessage(
        req.params.id,
        req.user.id,
        req.body
      );
      res.status(201).json({ message });
    } catch (error) {
      sendRouteError(res, error, "Could not send chat message");
    }
  };
}

export function createAskHandler(answer = answerMatchQuestion) {
  return async (req, res) => {
    try {
      res.json(await answer(req.params.id, req.body?.question));
    } catch (error) {
      sendRouteError(res, error, "Could not answer match question");
    }
  };
}

function parseSequence(value) {
  const sequence = Number(value || 0);
  return Number.isSafeInteger(sequence) && sequence >= 0
    ? sequence
    : null;
}

router.get("/", async (req, res) => {
  try {
    res.json(await getMatches());
  } catch (error) {
    sendRouteError(res, error, "Could not retrieve matches");
  }
});

router.get("/:id/balls", async (req, res) => {
  try {
    const since = parseSequence(req.query.since);

    if (since === null) {
      return res.status(400).json({ error: "Invalid sequence number" });
    }

    res.json({
      balls: await getBalls(req.params.id, since)
    });
  } catch (error) {
    sendRouteError(res, error, "Could not retrieve balls");
  }
});

router.get("/:id/scorecard", async (req, res) => {
  try {
    res.json(await getScorecard(req.params.id));
  } catch (error) {
    sendRouteError(res, error, "Could not retrieve scorecard");
  }
});

router.get("/:id/predictions", authenticate, async (req, res) => {
  try {
    res.json({
      predictions: await getPredictionHistory(req.params.id, req.user.id)
    });
  } catch (error) {
    sendRouteError(res, error, "Could not retrieve predictions");
  }
});

router.post("/:id/predictions", authenticate, async (req, res) => {
  try {
    const prediction = await createPrediction(
      req.params.id,
      req.user.id,
      req.body
    );
    res.status(201).json({ prediction });
  } catch (error) {
    sendRouteError(res, error, "Could not save prediction");
  }
});

router.get("/:id/leaderboard", authenticateOptional, async (req, res) => {
  try {
    res.json(await getLeaderboard(req.params.id, req.user?.id));
  } catch (error) {
    sendRouteError(res, error, "Could not retrieve leaderboard");
  }
});

router.get("/:id/chat", async (req, res) => {
  try {
    res.json({ messages: await getChatMessages(req.params.id) });
  } catch (error) {
    sendRouteError(res, error, "Could not retrieve chat");
  }
});

router.post("/:id/chat", authenticate, createChatMessageHandler());

router.post("/:id/ask", createAskHandler());

router.get("/:id/commentary", async (req, res) => {
  try {
    const since = parseSequence(req.query.since);
    if (since === null) {
      return res.status(400).json({ error: "Invalid sequence number" });
    }

    res.json({ commentary: await getBallCommentary(req.params.id, since) });
  } catch (error) {
    sendRouteError(res, error, "Could not retrieve commentary");
  }
});

router.get("/:id/innings-summaries", async (req, res) => {
  try {
    res.json({ summaries: await getInningsSummaries(req.params.id) });
  } catch (error) {
    sendRouteError(res, error, "Could not retrieve innings summaries");
  }
});

router.post("/:id/simulate",
  authenticate,
  authorize("admin"),
  async (req, res) => {
    try {
      const ball = await simulateBall(req.params.id);
      res.json({ ball });
    } catch (error) {
      sendRouteError(res, error, "Simulation failed");
    }
  }
);

export default router;