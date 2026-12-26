import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  askMatch,
  clearSession,
  getBalls,
  getChatMessages,
  getCommentary,
  getInningsSummaries,
  getLeaderboard,
  getMatches,
  getPredictions,
  getScorecard,
  getStoredUser,
  getVapidPublicKey,
  login,
  openMatchSocket,
  savePushSubscription,
  sendChatMessage,
  signup,
  submitPrediction
} from "./api.js";
import "./App.css";

const MATCH_ID = "demo";
const CHAT_EMOJIS = ["🏏", "🔥", "👏", "🎉", "😮", "💯"];
const NAV_ITEMS = [
  ["Dashboard", "DB"],
  ["Live Match", "LM"],
  ["Scorecard", "SC"],
  ["Predictions", "PR"],
  ["Leaderboard", "LB"],
  ["Fan Zone", "FZ"],
  ["Ask the Match", "AI"]
];

const WICKET_TOAST_DURATION_MS = 6000;

function formatWicketStatus(wicketType) {
  if (!wicketType || typeof wicketType !== "string") return "Wicket";
  const normalized = wicketType.trim().toLowerCase();
  if (normalized === "lbw") return "LBW";
  return normalized
    .split(/[_\s]+/)
    .filter(Boolean)
    .map(word => `${word[0].toUpperCase()}${word.slice(1)}`)
    .join(" ") || "Wicket";
}

function findBatterName(scorecard, ball) {
  const batterId = ball?.batter_id;
  if (batterId == null || !scorecard?.innings?.length) return null;

  const targetInningsNumber = Number(ball.innings_number);
  const matchingInnings = scorecard.innings.find(
    item => Number(item.inningsNumber) === targetInningsNumber
  );
  const matchPlayer = matchingInnings?.batting?.find(
    player => String(player.playerId) === String(batterId)
  );
  if (matchPlayer?.name) return matchPlayer.name;

  for (const item of scorecard.innings) {
    const found = item.batting?.find(
      player => String(player.playerId) === String(batterId)
    );
    if (found?.name) return found.name;
  }
  return null;
}

function readCache() {
  try {
    return JSON.parse(localStorage.getItem("krikbuzz.snapshot") || "null");
  } catch {
    localStorage.removeItem("krikbuzz.snapshot");
    return null;
  }
}

function mergeBalls(existing, incoming) {
  const bySequence = new Map(existing.map(ball => [Number(ball.seq), ball]));
  for (const ball of incoming) bySequence.set(Number(ball.seq), ball);
  return [...bySequence.values()]
    .sort((a, b) => Number(a.seq) - Number(b.seq))
    .slice(-80);
}

function activeInnings(scorecard) {
  const innings = scorecard?.innings || [];
  return innings.find(item => item.status === "active") || innings.at(-1) || null;
}

function connectionLabel(connection) {
  return {
    live: "Live",
    connecting: "Connecting",
    reconnecting: "Reconnecting",
    error: "Connection error",
    offline: "Offline"
  }[connection] || "Connection unknown";
}

function applyBallToScorecard(scorecard, ball) {
  const inningsNumber = Number(ball.innings_number);
  if (!scorecard || !Number.isSafeInteger(inningsNumber) || inningsNumber < 1) {
    return scorecard;
  }

  const innings = [...scorecard.innings];
  let index = innings.findIndex(
    item => Number(item.inningsNumber) === inningsNumber
  );

  if (index === -1) {
    const battingTemplate = [...innings].reverse().find(
      item => item.battingTeam === ball.batting_team
    );
    const bowlingTemplate = [...innings].reverse().find(
      item => item.bowlingTeam === ball.bowling_team
    );

    for (let position = 0; position < innings.length; position++) {
      if (
        innings[position].status === "active" &&
        Number(innings[position].inningsNumber) < inningsNumber
      ) {
        innings[position] = { ...innings[position], status: "completed" };
      }
    }

    innings.push({
      inningsId: ball.innings_id,
      inningsNumber,
      battingTeam: ball.batting_team,
      bowlingTeam: ball.bowling_team,
      status: "active",
      totalRuns: 0,
      wickets: 0,
      legalBalls: 0,
      strikerId: ball.striker_id || null,
      nonStrikerId: ball.non_striker_id || null,
      currentBowlerId: ball.current_bowler_id || null,
      overs: "0.0",
      extras: 0,
      extrasByType: [],
      batting: (battingTemplate?.batting || []).map(player => ({
        ...player,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        dismissals: 0
      })),
      bowling: (bowlingTemplate?.bowling || []).map(player => ({
        ...player,
        legalBalls: 0,
        overs: "0.0",
        runs: 0,
        wickets: 0,
        wides: 0,
        noBalls: 0,
        economy: 0
      })),
      fallOfWickets: []
    });
    index = innings.length - 1;
  }

  const current = innings[index];
  const batterRuns = Number(ball.runs_batter) || 0;
  const extras = Number(ball.extras) || 0;
  const totalRuns = Number(ball.total_runs) || 0;
  const legal = Boolean(ball.is_legal);
  const wicket = Boolean(ball.wicket);
  const extraType = ball.extra_type;
  const totalInningsRuns = Number(current.totalRuns) + totalRuns;
  const totalWickets = Number(current.wickets) + Number(wicket);
  const legalBalls = Number(current.legalBalls) + Number(legal);
  const batting = current.batting.map(player => {
    if (String(player.playerId) !== String(ball.batter_id)) return player;
    return {
      ...player,
      runs: Number(player.runs) + batterRuns,
      balls: Number(player.balls) + Number(legal || extraType === "no_ball"),
      fours: Number(player.fours) + Number(batterRuns === 4),
      sixes: Number(player.sixes) + Number(batterRuns === 6),
      dismissals: Number(player.dismissals) + Number(wicket)
    };
  });
  const bowling = current.bowling.map(player => {
    if (String(player.playerId) !== String(ball.bowler_id)) return player;
    const playerLegalBalls = Number(player.legalBalls) + Number(legal);
    return {
      ...player,
      legalBalls: playerLegalBalls,
      overs: oversText(playerLegalBalls),
      runs: Number(player.runs) + totalRuns,
      wickets: Number(player.wickets) + Number(wicket),
      wides: Number(player.wides) + Number(extraType === "wide"),
      noBalls: Number(player.noBalls) + Number(extraType === "no_ball"),
      economy: playerLegalBalls
        ? Number(((
          Number(player.runs) + totalRuns
        ) / (playerLegalBalls / 6)).toFixed(2))
        : 0
    };
  });
  const extrasByType = [...(current.extrasByType || [])];

  if (extras > 0) {
    const extraIndex = extrasByType.findIndex(item => item.type === extraType);
    if (extraIndex === -1) {
      extrasByType.push({ type: extraType, runs: extras });
    } else {
      extrasByType[extraIndex] = {
        ...extrasByType[extraIndex],
        runs: Number(extrasByType[extraIndex].runs) + extras
      };
    }
  }

  const fallOfWickets = wicket
    ? [
      ...current.fallOfWickets,
      { seq: Number(ball.seq), score: totalInningsRuns, wicket: totalWickets }
    ]
    : current.fallOfWickets;

  innings[index] = {
    ...current,
    totalRuns: totalInningsRuns,
    wickets: totalWickets,
    legalBalls,
    overs: oversText(legalBalls),
    strikerId: ball.striker_id ?? current.strikerId,
    nonStrikerId: ball.non_striker_id ?? current.nonStrikerId,
    currentBowlerId: ball.current_bowler_id ?? current.currentBowlerId,
    extras: Number(current.extras) + extras,
    extrasByType,
    batting,
    bowling,
    fallOfWickets
  };

  return { ...scorecard, innings };
}

function oversText(legalBalls = 0) {
  const balls = Number(legalBalls);
  return `${Math.floor(balls / 6)}.${balls % 6}`;
}

function clockText(value) {
  if (!value) return "Just now";
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit"
  }).format(new Date(value));
}

function initials(name = "") {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join("");
}

function App() {
  const cached = useMemo(() => readCache(), []);
  const [section, setSection] = useState("Dashboard");
  const [navExpanded, setNavExpanded] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [matches, setMatches] = useState(cached?.matches || []);
  const [scorecard, setScorecard] = useState(cached?.scorecard || null);
  const [balls, setBalls] = useState(cached?.balls || []);
  const [commentary, setCommentary] = useState({});
  const [summaries, setSummaries] = useState(cached?.summaries || []);
  const [messages, setMessages] = useState([]);
  const [predictions, setPredictions] = useState([]);
  const [leaderboard, setLeaderboard] = useState([]);
  const [currentUserRank, setCurrentUserRank] = useState(null);
  const [user, setUser] = useState(getStoredUser);
  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState("login");
  const [authError, setAuthError] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [loading, setLoading] = useState(!cached?.scorecard);
  const [error, setError] = useState("");
  const [connection, setConnection] = useState("connecting");
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [predictionMessage, setPredictionMessage] = useState("");
  const [chatMessage, setChatMessage] = useState("");
  const [chatNotice, setChatNotice] = useState("");
  const [chatNoticeType, setChatNoticeType] = useState("info");
  const [question, setQuestion] = useState("");
  const [answers, setAnswers] = useState([]);
  const [asking, setAsking] = useState(false);
  const [askError, setAskError] = useState("");
  const [voiceActive, setVoiceActive] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState("");
  const [pushNotice, setPushNotice] = useState("");
  const [wicketToasts, setWicketToasts] = useState([]);
  const [refreshing, setRefreshing] = useState(false);
  const [readyForLive, setReadyForLive] = useState(Boolean(cached?.scorecard));
  const [isMobileViewport, setIsMobileViewport] = useState(
    () => window.matchMedia("(max-width: 760px)").matches
  );
  const socketRef = useRef(null);
  const retryTimerRef = useRef(null);
  const recognitionRef = useRef(null);
  const authButtonRef = useRef(null);
  const modalCloseRef = useRef(null);
  const sectionRef = useRef(section);
  const userRef = useRef(user);
  const scorecardRef = useRef(scorecard);
  const seenWicketKeysRef = useRef(new Set());
  const toastTimersRef = useRef(new Map());
  const currentSequenceRef = useRef(Number(cached?.latestSeq || 0));
  const initialLoadedRef = useRef(Boolean(cached?.scorecard));
  const lastCompletedOverKeyRef = useRef("");

  useEffect(() => {
    sectionRef.current = section;
  }, [section]);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  useEffect(() => {
    scorecardRef.current = scorecard;
  }, [scorecard]);

  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      for (const timer of timers.values()) {
        window.clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const dismissWicketToast = useCallback(id => {
    const timer = toastTimersRef.current.get(id);
    if (timer) {
      window.clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
    setWicketToasts(previous => previous.filter(toast => toast.id !== id));
  }, []);

  const showWicketToast = useCallback(ball => {
    if (!ball?.wicket) return;
    const seq = Number(ball.seq);
    if (!Number.isSafeInteger(seq)) return;

    const matchId = String(ball.match_id || MATCH_ID);
    const id = `${matchId}:${seq}`;
    if (seenWicketKeysRef.current.has(id)) return;

    seenWicketKeysRef.current.add(id);
    if (seenWicketKeysRef.current.size > 200) {
      const oldest = seenWicketKeysRef.current.values().next().value;
      seenWicketKeysRef.current.delete(oldest);
    }

    const batterName = findBatterName(scorecardRef.current, ball);
    const overLabel = ball.over_number != null && ball.ball_number != null
      ? `Over ${ball.over_number}.${ball.ball_number}`
      : null;

    setWicketToasts(previous => [
      ...previous,
      {
        id,
        matchId,
        seq,
        batterName,
        wicketStatus: formatWicketStatus(ball.wicket_type),
        overLabel,
        battingTeam: ball.batting_team || null
      }
    ]);

    const timer = window.setTimeout(() => {
      toastTimersRef.current.delete(id);
      setWicketToasts(previous => previous.filter(toast => toast.id !== id));
    }, WICKET_TOAST_DURATION_MS);
    toastTimersRef.current.set(id, timer);
  }, []);

  useEffect(() => {
    const media = window.matchMedia("(max-width: 760px)");
    const updateViewport = event => setIsMobileViewport(event.matches);
    media.addEventListener("change", updateViewport);
    return () => media.removeEventListener("change", updateViewport);
  }, []);

  useEffect(() => {
    const onKeyDown = event => {
      if (event.key !== "Escape") return;
      if (authOpen) {
        setAuthOpen(false);
        authButtonRef.current?.focus();
      } else if (mobileNavOpen) {
        setMobileNavOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [authOpen, mobileNavOpen]);

  useEffect(() => {
    if (authOpen) {
      modalCloseRef.current?.focus();
    }
  }, [authOpen]);

  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
      if ("speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const match = matches.find(item => item.id === MATCH_ID) || matches[0] || null;
  const inning = activeInnings(scorecard);
  const runRate = inning?.legalBalls
    ? (Number(inning.totalRuns) / (Number(inning.legalBalls) / 6)).toFixed(2)
    : "0.00";
  const recentBalls = [...balls].slice(-12).reverse();

  const loadInitial = useCallback(async () => {
    try {
      const [matchRows, card, summaryResult, commentaryResult] = await Promise.all([
        getMatches(),
        getScorecard(MATCH_ID),
        getInningsSummaries(MATCH_ID),
        getCommentary(MATCH_ID, Math.max(0, currentSequenceRef.current - 80))
      ]);

      const demoMatch = matchRows.find(item => item.id === MATCH_ID) || matchRows[0];
      const latest = demoMatch
        ? Math.max(0, Number(demoMatch.next_seq || 1) - 1)
        : currentSequenceRef.current;
      const startAt = initialLoadedRef.current
        ? currentSequenceRef.current
        : Math.max(0, latest - 40);
      const history = await getBalls(MATCH_ID, startAt);
      currentSequenceRef.current = Math.max(
        currentSequenceRef.current,
        latest,
        ...history.balls.map(ball => Number(ball.seq))
      );

      setMatches(matchRows);
      setScorecard(card);
      setSummaries(summaryResult.summaries || []);
      setCommentary(Object.fromEntries(
        (commentaryResult.commentary || []).map(item => [
          Number(item.seq),
          item.commentary
        ])
      ));
      setBalls(previous => mergeBalls(previous, history.balls));
      setError("");
      setRefreshing(false);
      initialLoadedRef.current = true;
      setReadyForLive(true);
      setLoading(false);
      setIsOnline(navigator.onLine);
    } catch (loadError) {
      setLoading(false);
      setRefreshing(false);
      setIsOnline(navigator.onLine);
      if (cached?.scorecard) {
        setError("Showing the last saved scorecard. Reconnect to refresh live data.");
      } else {
        setError(loadError.message || "Could not load the live match.");
      }
    }
  }, [cached]);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

  useEffect(() => {
    const updateOnline = () => {
      setIsOnline(navigator.onLine);
      if (navigator.onLine) void loadInitial();
    };
    window.addEventListener("online", updateOnline);
    window.addEventListener("offline", updateOnline);
    return () => {
      window.removeEventListener("online", updateOnline);
      window.removeEventListener("offline", updateOnline);
    };
  }, [loadInitial]);

  const receiveBall = useCallback(async ball => {
    const seq = Number(ball.seq);
    if (!Number.isSafeInteger(seq) || seq <= currentSequenceRef.current) return;

    let incoming = [ball];
    if (seq > currentSequenceRef.current + 1) {
      try {
        const missed = await getBalls(MATCH_ID, currentSequenceRef.current);
        incoming = missed.balls;
        if (!incoming.some(item => Number(item.seq) === seq)) incoming.push(ball);
      } catch {
        setError("Live sequence gap detected. Reconnecting to replay missed deliveries.");
        socketRef.current?.close();
        return;
      }
    }

    const ordered = incoming.sort((a, b) => Number(a.seq) - Number(b.seq));
    setBalls(previous => mergeBalls(previous, ordered));
    setScorecard(previous =>
      ordered.reduce(applyBallToScorecard, previous)
    );
    setMatches(previous => ordered.reduce((rows, item) => {
      const inningsNumber = Number(item.innings_number);
      const sameInnings = matchRow =>
        Number(matchRow.current_innings) === inningsNumber;
      return rows.map(matchRow => {
        if (String(matchRow.id) !== MATCH_ID) return matchRow;
        return {
          ...matchRow,
          current_innings: inningsNumber,
          runs: (sameInnings(matchRow) ? Number(matchRow.runs) : 0) +
            (Number(item.total_runs) || 0),
          wickets: (sameInnings(matchRow) ? Number(matchRow.wickets) : 0) +
            Number(Boolean(item.wicket)),
          legal_balls: (sameInnings(matchRow) ? Number(matchRow.legal_balls) : 0) +
            Number(Boolean(item.is_legal))
        };
      });
    }, previous));
    for (const item of ordered) {
      currentSequenceRef.current = Math.max(
        currentSequenceRef.current,
        Number(item.seq)
      );
      if (item.wicket) {
        showWicketToast(item);
      }
    }

    const lastBall = ordered.at(-1);
    const completedAnOver = ordered.some(item =>
      Boolean(item.is_legal) && Number(item.ball_number) === 6
    );
    if (lastBall && completedAnOver) {
      const overKey = `${lastBall.innings_number}-${lastBall.over_number}`;
      if (overKey !== lastCompletedOverKeyRef.current) {
        lastCompletedOverKeyRef.current = overKey;
        if (sectionRef.current === "Leaderboard" || sectionRef.current === "Predictions") {
          void getLeaderboard(MATCH_ID)
            .then(board => {
              setLeaderboard(board.leaderboard || []);
              setCurrentUserRank(board.currentUserRank);
            })
            .catch(() => {});
        }
        if (sectionRef.current === "Predictions" && userRef.current) {
          void getPredictions(MATCH_ID)
            .then(result => setPredictions(result.predictions || []))
            .catch(() => {});
        }
      }
    }
    setError("");
  }, [showWicketToast]);

  useEffect(() => {
    if (!readyForLive) return undefined;
    let closed = false;
    let retryDelay = 1000;

    const connect = () => {
      if (closed || !navigator.onLine) {
        setConnection("offline");
        return;
      }

      setConnection("connecting");
      const socket = openMatchSocket(MATCH_ID, currentSequenceRef.current);
      socketRef.current = socket;

      socket.onopen = () => {
        retryDelay = 1000;
        setConnection("live");
      };
      socket.onmessage = event => {
        let payload;
        try {
          payload = JSON.parse(event.data);
        } catch {
          setConnection("error");
          return;
        }

        if (payload.type === "ball") {
          void receiveBall(payload);
        } else if (payload.type === "commentary") {
          setCommentary(previous => ({
            ...previous,
            [Number(payload.seq)]: payload.commentary
          }));
        } else if (payload.type === "chat") {
          setMessages(previous => {
            if (previous.some(message => String(message.id) === String(payload.id))) {
              return previous;
            }
            return [...previous, payload].slice(-100);
          });
        } else if (payload.type === "innings_summary") {
          setSummaries(previous => [
            ...previous.filter(item => Number(item.innings_number) !== Number(payload.innings_number)),
            payload
          ]);
        }
      };
      socket.onerror = () => setConnection("error");
      socket.onclose = () => {
        if (closed) return;
        setConnection(navigator.onLine ? "reconnecting" : "offline");
        retryTimerRef.current = window.setTimeout(connect, retryDelay);
        retryDelay = Math.min(retryDelay * 2, 15000);
      };
    };

    connect();
    return () => {
      closed = true;
      window.clearTimeout(retryTimerRef.current);
      socketRef.current?.close();
    };
  }, [readyForLive, isOnline, receiveBall]);

  const handleApiAuthFailure = useCallback(apiError => {
    if (apiError?.status === 401) {
      clearSession();
      setUser(null);
      setPredictions([]);
      setAuthOpen(true);
      return true;
    }
    return false;
  }, []);

  useEffect(() => {
    if (section === "Fan Zone") {
      getChatMessages(MATCH_ID)
        .then(result => setMessages(result.messages || []))
        .catch(chatError => {
          setChatNoticeType("error");
          setChatNotice(chatError.message);
        });
    }
    if (section === "Predictions" && user) {
      Promise.all([getPredictions(MATCH_ID), getLeaderboard(MATCH_ID)])
        .then(([predictionResult, board]) => {
          setPredictions(predictionResult.predictions || []);
          setLeaderboard(board.leaderboard || []);
          setCurrentUserRank(board.currentUserRank);
        })
        .catch(predictionError => {
          if (!handleApiAuthFailure(predictionError)) {
            setPredictionMessage(predictionError.message);
          }
        });
    }
    if (section === "Leaderboard") {
      getLeaderboard(MATCH_ID)
        .then(board => {
          setLeaderboard(board.leaderboard || []);
          setCurrentUserRank(board.currentUserRank);
        })
        .catch(boardError => setError(boardError.message));
    }
  }, [section, user, handleApiAuthFailure]);

  useEffect(() => {
    if (!scorecard) return;
    try {
      localStorage.setItem("krikbuzz.snapshot", JSON.stringify({
        matches,
        scorecard,
        balls,
        summaries,
        latestSeq: currentSequenceRef.current
      }));
    } catch {
      console.warn("Could not save the latest scorecard for offline use");
    }
  }, [matches, scorecard, balls, summaries]);

  async function submitAuth(event) {
    event.preventDefault();
    setAuthBusy(true);
    setAuthError("");
    const form = new FormData(event.currentTarget);
    const payload = {
      email: String(form.get("email") || ""),
      password: String(form.get("password") || "")
    };

    try {
      const loggedInUser = authMode === "signup"
        ? await signup({ ...payload, name: String(form.get("name") || "") })
        : await login(payload);
      setUser(loggedInUser);
      setAuthOpen(false);
    } catch (authFailure) {
      setAuthError(authFailure.message);
    } finally {
      setAuthBusy(false);
    }
  }

  function signOut() {
    clearSession();
    setUser(null);
    setPredictions([]);
    setSection("Dashboard");
  }

  async function submitOverPrediction(event) {
    event.preventDefault();
    setPredictionMessage("");
    const form = new FormData(event.currentTarget);
    const bucket = String(form.get("bucket") || "");
    const over = Math.ceil(Number(inning?.legalBalls || 0) / 6) + 1;

    try {
      await submitPrediction(MATCH_ID, {
        innings: Number(inning?.inningsNumber || 1),
        over,
        bucket
      });
      setPredictionMessage("Prediction locked in. Good luck!");
      const history = await getPredictions(MATCH_ID);
      setPredictions(history.predictions || []);
    } catch (predictionError) {
      if (!handleApiAuthFailure(predictionError)) {
        setPredictionMessage(predictionError.message);
      }
    }
  }

  async function submitChat(event) {
    event.preventDefault();
    if (!chatMessage.trim()) return;
    setChatNotice("");
    setChatNoticeType("info");

    try {
      const result = await sendChatMessage(MATCH_ID, chatMessage.trim());
      setMessages(previous => {
        if (previous.some(message => String(message.id) === String(result.message.id))) {
          return previous;
        }
        return [...previous, result.message].slice(-100);
      });
      setChatMessage("");
    } catch (chatError) {
      if (!handleApiAuthFailure(chatError)) {
        setChatNoticeType(chatError.status === 422 || chatError.status === 429 ? "warning" : "error");
        setChatNotice(chatError.message);
      }
    }
  }

  async function submitQuestion(event) {
    event.preventDefault();
    const asked = question.trim();
    if (!asked) return;
    setAsking(true);
    setAskError("");
    setVoiceStatus("");
    setAnswers(previous => [...previous, { role: "fan", text: asked }]);
    setQuestion("");

    try {
      const result = await askMatch(MATCH_ID, asked);
      setAnswers(previous => [...previous, { role: "assistant", text: result.answer }]);
    } catch (askFailure) {
      setAskError(askFailure.message);
    } finally {
      setAsking(false);
    }
  }

  function startVoiceInput() {
    if (voiceActive && recognitionRef.current) {
      recognitionRef.current.stop();
      setVoiceActive(false);
      setVoiceStatus("");
      return;
    }

    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setAskError("Voice input is not supported in this browser. You can still type a question.");
      return;
    }

    try {
      const recognition = new SpeechRecognition();
      recognitionRef.current = recognition;
      recognition.lang = "en-IN";
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;
      setVoiceActive(true);
      setVoiceStatus("Listening… speak your question now.");
      setAskError("");
      recognition.onresult = event => {
        const transcript = event.results[0][0].transcript;
        setQuestion(transcript);
        setVoiceStatus("Voice captured. Review or press Ask to send.");
        setVoiceActive(false);
      };
      recognition.onerror = () => {
        setAskError("Voice input could not be captured. Please try again or type your question.");
        setVoiceStatus("");
        setVoiceActive(false);
      };
      recognition.onend = () => {
        setVoiceActive(false);
        recognitionRef.current = null;
      };
      recognition.start();
    } catch {
      setVoiceActive(false);
      setVoiceStatus("");
      setAskError("Voice input could not start. Please try again or type your question.");
    }
  }

  async function enableWicketNotifications() {
    setPushNotice("");
    if (!user) {
      setPushNotice("Sign in to enable wicket notifications.");
      setAuthOpen(true);
      return;
    }
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
      setPushNotice("Push notifications are not supported by this browser.");
      return;
    }

    try {
      const permission = Notification.permission === "default"
        ? await Notification.requestPermission()
        : Notification.permission;
      if (permission !== "granted") {
        setPushNotice("Notification permission was not granted.");
        return;
      }

      const [{ publicKey }, registration] = await Promise.all([
        getVapidPublicKey(),
        navigator.serviceWorker.ready
      ]);
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: decodeVapidKey(publicKey)
      });
      await savePushSubscription(subscription.toJSON());
      setPushNotice("Wicket notifications are enabled on this device.");
    } catch (pushError) {
      setPushNotice(pushError.message || "Could not enable push notifications.");
    }
  }

  const activePredictionOver = Math.ceil(Number(inning?.legalBalls || 0) / 6) + 1;
  const existingPrediction = predictions.find(item =>
    Number(item.innings) === Number(inning?.inningsNumber) &&
    Number(item.over) === activePredictionOver
  );
  const predictionOpen = Boolean(
    inning?.status === "active" &&
    Number(inning.wickets || 0) < 10 &&
    activePredictionOver <= Number(match?.overs_limit || 20) &&
    !existingPrediction
  );

  return (
    <div className={`app-shell ${navExpanded ? "nav-expanded" : ""} ${mobileNavOpen ? "mobile-nav-open" : ""}`}>
      <a className="skip-link" href="#main-content">Skip to main content</a>
      <aside
        className="sidebar"
        aria-label="Main navigation"
        aria-hidden={isMobileViewport && !mobileNavOpen ? "true" : undefined}
        inert={isMobileViewport && !mobileNavOpen ? "" : undefined}
      >
        <a
          className="brand"
          href="#dashboard"
          onClick={event => {
            event.preventDefault();
            setSection("Dashboard");
            setMobileNavOpen(false);
          }}
        >
          <span className="brand-mark">K</span>
          <span className="brand-name">Krikbuzz<span>LIVE</span></span>
        </a>
        <button
          className="nav-expand"
          type="button"
          onClick={() => setNavExpanded(value => !value)}
          aria-label={navExpanded ? "Collapse navigation" : "Expand navigation"}
          aria-expanded={navExpanded}
        >
          <span aria-hidden="true">{navExpanded ? "‹" : "›"}</span>
          <span className="nav-label">{navExpanded ? "Collapse" : "Expand menu"}</span>
        </button>
        <nav className="nav-list">
          {NAV_ITEMS.map(([label, abbreviation]) => (
            <button
              key={label}
              type="button"
              className={`nav-item ${section === label ? "selected" : ""}`}
              onClick={() => {
                setSection(label);
                setMobileNavOpen(false);
              }}
              aria-current={section === label ? "page" : undefined}
              title={label}
            >
              <span className="nav-icon" aria-hidden="true">{abbreviation}</span>
              <span className="nav-label">{label}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-live">
            <span className={`status-dot ${connection === "live" ? "online" : connection}`} />
            <span className="nav-label">{connection === "live" ? "Live connection" : connectionLabel(connection)}</span>
          </div>
          <div className="profile-card">
            <span className="avatar">{initials(user?.name || "Fan")}</span>
            <span className="profile-copy">
              <strong>{user?.name || "Guest fan"}</strong>
              <small>{user ? user.role : "Following as guest"}</small>
            </span>
            {user
              ? <button type="button" className="quiet-button nav-label" onClick={signOut}>Sign out</button>
              : <button type="button" className="quiet-button nav-label" onClick={() => setAuthOpen(true)}>Sign in</button>}
          </div>
        </div>
      </aside>

      {mobileNavOpen && (
        <button className="mobile-scrim" aria-label="Close navigation" onClick={() => setMobileNavOpen(false)} />
      )}

      <main id="main-content" className="main-content" tabIndex={-1}>
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="mobile-menu-button"
              onClick={() => setMobileNavOpen(value => !value)}
              aria-label={mobileNavOpen ? "Close navigation" : "Open navigation"}
              aria-expanded={mobileNavOpen}
            >
              <span />
              <span />
              <span />
            </button>
            <div>
              <p className="eyebrow">India AI Open 2026 · Round 2</p>
              <h1>{section}</h1>
            </div>
          </div>
          <div className="topbar-actions">
            <span className={`connection-pill ${connection}`} role="status" aria-live="polite">
              <span className={`status-dot ${connection === "live" ? "online" : connection}`} />
              {connectionLabel(connection)}
            </span>
            <button
              ref={authButtonRef}
              className="user-button"
              type="button"
              onClick={() => user ? signOut() : setAuthOpen(true)}
              aria-label={user ? `Sign out ${user.name}` : "Sign in"}
            >
              <span className="avatar">{initials(user?.name || "Fan")}</span>
              <span>{user?.name || "Sign in"}</span>
            </button>
          </div>
        </header>

        {!isOnline && (
          <div className="offline-banner" role="status">
            You are offline. Showing the most recently saved scorecard.
          </div>
        )}
        {error && (
          <div className="notice-banner" role="status">
            <span>{error}</span>
            <button type="button" onClick={() => {
              setRefreshing(true);
              void loadInitial();
            }}>Retry</button>
          </div>
        )}
        {loading ? (
          <div className="loading-state" role="status" aria-live="polite">
            <span className="spinner" />
            <p>Connecting to the live match…</p>
          </div>
        ) : !scorecard ? (
          <section className="empty-state">
            <span className="empty-icon">!</span>
            <h2>Match data is not available</h2>
            <p>When the demo match is online, its live score will appear here.</p>
            <button className="button button-primary" onClick={() => {
              setRefreshing(true);
              void loadInitial();
            }} disabled={refreshing}>Try again</button>
          </section>
        ) : (
          <div className="page-content">
            {section === "Dashboard" && (
              <Dashboard
                match={match}
                inning={inning}
                runRate={runRate}
                balls={recentBalls}
                commentary={commentary}
                summaries={summaries}
                onNavigate={setSection}
              />
            )}
            {section === "Live Match" && (
              <LiveMatch
                match={match}
                inning={inning}
                runRate={runRate}
                balls={recentBalls}
                commentary={commentary}
                connection={connection}
              />
            )}
            {section === "Scorecard" && <Scorecard scorecard={scorecard} summaries={summaries} />}
            {section === "Predictions" && (
              <Predictions
                inning={inning}
                predictions={predictions}
                open={predictionOpen}
                over={activePredictionOver}
                message={predictionMessage}
                onSubmit={submitOverPrediction}
                onSignIn={() => setAuthOpen(true)}
                user={user}
              />
            )}
            {section === "Leaderboard" && (
              <Leaderboard
                entries={leaderboard}
                currentUserRank={currentUserRank}
                onRetry={() => getLeaderboard(MATCH_ID).then(result => {
                  setLeaderboard(result.leaderboard || []);
                  setCurrentUserRank(result.currentUserRank);
                }).catch(loadError => setError(loadError.message))}
              />
            )}
            {section === "Fan Zone" && (
              <FanZone
                messages={messages}
                value={chatMessage}
                onChange={setChatMessage}
                onSubmit={submitChat}
                notice={chatNotice}
                noticeType={chatNoticeType}
                connection={connection}
                user={user}
                onSignIn={() => setAuthOpen(true)}
                onEnableNotifications={enableWicketNotifications}
                pushNotice={pushNotice}
              />
            )}
            {section === "Ask the Match" && (
              <AskTheMatch
                question={question}
                setQuestion={setQuestion}
                answers={answers}
                asking={asking}
                error={askError}
                voiceActive={voiceActive}
                voiceStatus={voiceStatus}
                onSubmit={submitQuestion}
                onVoice={startVoiceInput}
              />
            )}
          </div>
        )}
        <footer className="app-footer">
          <span>Krikbuzz Live</span>
          <span>Real-time cricket, grounded in every ball.</span>
        </footer>
      </main>

      <WicketToastStack toasts={wicketToasts} onDismiss={dismissWicketToast} />

      {authOpen && (
        <div
          className="modal-backdrop"
          onClick={event => {
            if (event.target === event.currentTarget) {
              setAuthOpen(false);
              authButtonRef.current?.focus();
            }
          }}
        >
          <section className="auth-modal" role="dialog" aria-modal="true" aria-labelledby="auth-title">
            <button
              ref={modalCloseRef}
              className="modal-close"
              type="button"
              onClick={() => {
                setAuthOpen(false);
                authButtonRef.current?.focus();
              }}
              aria-label="Close sign in dialog"
            >×</button>
            <span className="brand-mark">K</span>
            <p className="eyebrow">Join the live match</p>
            <h2 id="auth-title">{authMode === "login" ? "Welcome back" : "Create your fan account"}</h2>
            <p className="auth-intro">Sign in to predict, chat and climb the leaderboard.</p>
            <form className="stack-form" onSubmit={submitAuth}>
              {authMode === "signup" && (
                <label>
                  Name
                  <input name="name" autoComplete="name" minLength="2" maxLength="100" required />
                </label>
              )}
              <label>
                Email
                <input name="email" type="email" autoComplete="email" required />
              </label>
              <label>
                Password
                <input name="password" type="password" autoComplete={authMode === "login" ? "current-password" : "new-password"} minLength="8" maxLength="72" required />
              </label>
              {authError && <p className="form-error" role="alert">{authError}</p>}
              <button className="button button-primary button-full" disabled={authBusy}>
                {authBusy ? "Please wait…" : authMode === "login" ? "Sign in" : "Create account"}
              </button>
            </form>
            <p className="auth-switch">
              {authMode === "login" ? "New to Krikbuzz?" : "Already have an account?"}
              {" "}
              <button type="button" onClick={() => {
                setAuthMode(authMode === "login" ? "signup" : "login");
                setAuthError("");
              }}>{authMode === "login" ? "Create an account" : "Sign in"}</button>
            </p>
          </section>
        </div>
      )}
    </div>
  );
}

function WicketToastStack({ toasts, onDismiss }) {
  if (!toasts.length) return null;

  return (
    <div
      className="wicket-toast-stack"
      role="region"
      aria-label="Live wicket alerts"
      aria-live="polite"
      aria-relevant="additions"
    >
      {toasts.map(toast => (
        <article className="wicket-toast" key={toast.id} data-wicket-key={toast.id}>
          <span className="wicket-toast-badge" aria-hidden="true">W</span>
          <div className="wicket-toast-body">
            <p className="wicket-toast-eyebrow">
              Wicket{toast.overLabel ? ` · ${toast.overLabel}` : ""}
            </p>
            <strong>{toast.batterName || "Wicket fallen"}</strong>
            <span className="wicket-toast-meta">
              {toast.wicketStatus}
              {toast.battingTeam ? ` · ${toast.battingTeam}` : ""}
              {` · Ball #${toast.seq}`}
            </span>
          </div>
          <button
            type="button"
            className="wicket-toast-close"
            onClick={() => onDismiss(toast.id)}
            aria-label={`Dismiss wicket alert for ball ${toast.seq}`}
          >×</button>
        </article>
      ))}
    </div>
  );
}

function ScoreHero({ match, inning, runRate }) {
  const teams = [match?.team_a || inning?.battingTeam || "Home", match?.team_b || inning?.bowlingTeam || "Away"];

  return (
    <section className="score-hero">
      <div className="hero-topline">
        <span className="live-tag"><span className="status-dot online" /> Live match</span>
        <span className="match-meta">Demo match <span className="meta-separator">/</span> T20</span>
      </div>
      <div className="match-score">
        <div className="team-block">
          <span className="team-badge">{initials(teams[0])}</span>
          <strong>{teams[0]}</strong>
        </div>
        <div className="score-center" aria-live="polite" aria-atomic="true">
          <strong>{inning ? `${inning.totalRuns}/${inning.wickets}` : "—"}</strong>
          <span>{inning ? `${inning.battingTeam} batting` : "Waiting for play"}</span>
        </div>
        <div className="team-block team-block-right">
          <span className="team-badge team-badge-alt">{initials(teams[1])}</span>
          <strong>{teams[1]}</strong>
        </div>
      </div>
      <div className="hero-stats">
        <div><span>Overs</span><strong>{oversText(inning?.legalBalls)}</strong></div>
        <div><span>Run rate</span><strong>{runRate}</strong></div>
        <div><span>Innings</span><strong>{inning?.inningsNumber || "—"}</strong></div>
        <div><span>Status</span><strong className="live-word">● Live</strong></div>
      </div>
    </section>
  );
}

function BallFeed({ balls, commentary, compact = false }) {
  if (!balls.length) {
    return <div className="empty-inline">The first delivery is moments away.</div>;
  }

  return (
    <div className={`ball-feed ${compact ? "compact-feed" : ""}`}>
      {balls.map(ball => {
        const outcome = ball.wicket
          ? "W"
          : ball.extra_type === "wide"
            ? "Wd"
            : ball.extra_type === "no_ball"
              ? "Nb"
              : ball.total_runs;
        return (
          <article className="ball-row" key={ball.seq}>
            <span className={`ball-outcome ${ball.wicket ? "wicket" : Number(ball.total_runs) >= 4 ? "boundary" : ""}`}>
              {outcome}
            </span>
            <div className="ball-copy">
              <div className="ball-caption">
                <strong>Over {ball.over_number}.{ball.ball_number}</strong>
                <span>Ball #{ball.seq}</span>
              </div>
              <p>{commentary[Number(ball.seq)] || deliveryText(ball)}</p>
            </div>
            <time>{clockText(ball.created_at)}</time>
          </article>
        );
      })}
    </div>
  );
}

function deliveryText(ball) {
  if (ball.wicket) return "Wicket!";
  if (ball.extra_type === "wide") return "Wide ball";
  if (ball.extra_type === "no_ball") return "No-ball";
  if (Number(ball.total_runs) === 0) return "Dot ball";
  return `${ball.total_runs} run${Number(ball.total_runs) === 1 ? "" : "s"}`;
}

function Dashboard({ match, inning, runRate, balls, commentary, summaries, onNavigate }) {
  const latestSummary = summaries.at(-1);
  return (
    <div className="dashboard-grid">
      <div className="dashboard-main">
        <ScoreHero match={match} inning={inning} runRate={runRate} />
        <section className="panel">
          <div className="panel-heading">
            <div><p className="eyebrow">Ball by ball</p><h2>Recent deliveries</h2></div>
            <button className="text-link" onClick={() => onNavigate("Live Match")}>Full live view <span aria-hidden="true">→</span></button>
          </div>
          <BallFeed balls={balls.slice(0, 5)} commentary={commentary} compact />
        </section>
        {latestSummary?.highlights?.length > 0 && (
          <section className="panel summary-panel">
            <p className="eyebrow">Innings {latestSummary.innings_number} recap</p>
            <h2>Three moments from the innings</h2>
            <ol className="highlight-list">
              {latestSummary.highlights.map((highlight, index) => <li key={`${index}-${highlight}`}>{highlight}</li>)}
            </ol>
          </section>
        )}
      </div>
      <aside className="dashboard-side">
        <section className="panel side-panel">
          <div className="panel-heading"><div><p className="eyebrow">Your match centre</p><h2>Make it count</h2></div></div>
          <button className="feature-link" onClick={() => onNavigate("Predictions")}><span className="feature-icon">01</span><span><strong>Predict the next over</strong><small>Pick a score range and earn points</small></span><b>→</b></button>
          <button className="feature-link" onClick={() => onNavigate("Leaderboard")}><span className="feature-icon blue">02</span><span><strong>Climb the leaderboard</strong><small>See how your cricket brain ranks</small></span><b>→</b></button>
          <button className="feature-link" onClick={() => onNavigate("Fan Zone")}><span className="feature-icon green">03</span><span><strong>Join the Fan Zone</strong><small>Celebrate every boundary together</small></span><b>→</b></button>
        </section>
        <section className="panel pulse-panel">
          <div className="pulse-icon">✦</div>
          <p className="eyebrow">Ask the match</p>
          <h2>Curious about a stat?</h2>
          <p>Get a quick answer grounded in the live scorecard.</p>
          <button className="button button-outline button-full" onClick={() => onNavigate("Ask the Match")}>Ask a question <span aria-hidden="true">→</span></button>
        </section>
        <section className="mini-stat">
          <div><span className="mini-stat-icon">↗</span><span><small>Current run rate</small><strong>{runRate}</strong></span></div>
          <span className="mini-stat-label">{inning?.legalBalls ? `${inning.legalBalls} legal balls` : "Match underway"}</span>
        </section>
      </aside>
    </div>
  );
}

function LiveMatch({ match, inning, runRate, balls, commentary, connection }) {
  const striker = inning?.batting?.find(player => player.playerId === inning?.strikerId);
  const nonStriker = inning?.batting?.find(player => player.playerId === inning?.nonStrikerId);
  const bowler = inning?.bowling?.find(player => player.playerId === inning?.currentBowlerId);
  return (
    <div className="content-stack">
      <ScoreHero match={match} inning={inning} runRate={runRate} />
      <div className="two-column">
        <section className="panel">
          <div className="panel-heading"><div><p className="eyebrow">Live feed</p><h2>Latest ball-by-ball</h2></div><span className={`connection-pill ${connection}`}><span className={`status-dot ${connection === "live" ? "online" : connection}`} />{connectionLabel(connection)}</span></div>
          <BallFeed balls={[...balls].reverse()} commentary={commentary} />
        </section>
        <aside className="content-stack">
          <section className="panel">
            <p className="eyebrow">At the crease</p>
            <h2>Batting now</h2>
            {striker || nonStriker ? (
              <div className="player-pair">
                {[striker, nonStriker].filter(Boolean).map((player, index) => (
                  <div className="player-line" key={player.playerId || player.name}>
                    <span className={`player-avatar ${index ? "muted" : ""}`}>{initials(player.name)}</span>
                    <span><strong>{player.name}</strong><small>{index ? "Non-striker" : "On strike"}</small></span>
                    <b>{player.runs} <small>runs</small></b>
                  </div>
                ))}
              </div>
            ) : <div className="empty-inline">Batting details will appear with the scorecard.</div>}
          </section>
          <section className="panel">
            <p className="eyebrow">Current over</p>
            <h2>Bowling</h2>
            {bowler ? (
              <div className="player-line">
                <span className="player-avatar muted">{initials(bowler.name)}</span>
                <span><strong>{bowler.name}</strong><small>{bowler.overs} overs · {bowler.wickets} wickets</small></span>
                <b>{bowler.runs} <small>runs</small></b>
              </div>
            ) : <div className="empty-inline">Bowling details will appear with the scorecard.</div>}
          </section>
          <section className="panel live-note">
            <span className="pulse-ring"><span /></span>
            <div><p className="eyebrow">Match feed</p><h3>{connection === "live" ? "You are up to date" : `${connectionLabel(connection)} to live feed`}</h3><p>Missed deliveries are replayed in sequence when connection returns.</p></div>
          </section>
        </aside>
      </div>
    </div>
  );
}

function Scorecard({ scorecard, summaries = [] }) {
  if (!scorecard.innings?.length) {
    return <EmptyPanel title="No innings yet" text="The scorecard will appear when the demo match starts." />;
  }

  const currentInning = activeInnings(scorecard);
  const summaryByInnings = new Map(
    summaries.map(item => [Number(item.innings_number), item.highlights || []])
  );
  const orderedInnings = currentInning
    ? [
      currentInning,
      ...scorecard.innings.filter(
        inning => inning.inningsNumber !== currentInning.inningsNumber
      )
    ]
    : [];

  return (
    <div className="content-stack">
      <div className="page-heading">
        <div><p className="eyebrow">Match breakdown</p><h2>Full scorecard</h2><p>Player and innings totals from stored deliveries.</p></div>
      </div>
      {orderedInnings.map(inning => {
        const highlights = summaryByInnings.get(Number(inning.inningsNumber)) || [];
        return (
          <section className="panel scorecard-panel" key={inning.inningsNumber}>
            <div className="innings-heading">
              <div><p className="eyebrow">Innings {inning.inningsNumber} · {inning.status}</p><h2>{inning.battingTeam}</h2><p>vs {inning.bowlingTeam}</p></div>
              <strong className="innings-total">{inning.totalRuns}/{inning.wickets}<small>{inning.overs} overs</small></strong>
            </div>
            {highlights.length > 0 && (
              <div className="innings-summary-box">
                <p className="eyebrow">Innings highlights</p>
                <ol className="highlight-list">
                  {highlights.map((highlight, index) => <li key={`${index}-${highlight}`}>{highlight}</li>)}
                </ol>
              </div>
            )}
            <div className="table-wrap">
            <table>
              <caption>Batting scorecard for {inning.battingTeam}</caption>
              <thead><tr><th scope="col">Batter</th><th scope="col">R</th><th scope="col">B</th><th scope="col">4s</th><th scope="col">6s</th></tr></thead>
              <tbody>{inning.batting.map(player => (
                <tr key={player.playerId}><th scope="row">{player.name}{player.dismissals ? <small className="dismissed"> · out</small> : ""}</th><td>{player.runs}</td><td>{player.balls}</td><td>{player.fours}</td><td>{player.sixes}</td></tr>
              ))}</tbody>
            </table>
          </div>
          <div className="table-wrap">
            <table>
              <caption>Bowling scorecard</caption>
              <thead><tr><th scope="col">Bowler</th><th scope="col">O</th><th scope="col">R</th><th scope="col">W</th><th scope="col">Econ</th></tr></thead>
              <tbody>{inning.bowling.map(player => (
                <tr key={player.playerId}><th scope="row">{player.name}</th><td>{player.overs}</td><td>{player.runs}</td><td>{player.wickets}</td><td>{player.economy}</td></tr>
              ))}</tbody>
            </table>
          </div>
          <div className="scorecard-extras"><strong>Extras</strong><span>{inning.extras} ({inning.extrasByType.map(item => `${item.type || "other"} ${item.runs}`).join(", ") || "none"})</span></div>
          {inning.fallOfWickets.length > 0 && (
            <div className="scorecard-extras"><strong>Fall of wickets</strong><span>{inning.fallOfWickets.map(item => `${item.score}/${item.wicket} (ball ${item.seq})`).join(" · ")}</span></div>
          )}
          </section>
        );
      })}
    </div>
  );
}

function Predictions({ inning, predictions, open, over, message, onSubmit, onSignIn, user }) {
  const own = predictions.find(item =>
    Number(item.innings) === Number(inning?.inningsNumber) &&
    Number(item.over) === over
  );

  return (
    <div className="two-column">
      <section className="panel prediction-panel">
        <p className="eyebrow">Your call</p>
        <h2>How many runs in the next over?</h2>
        <p className="muted-copy">Choose one range before the first legal ball. Exact calls earn 10 points; a neighbouring range earns 3.</p>
        <div className="over-chip">Innings {inning?.inningsNumber || 1} <span>·</span> Over {over}</div>
        {own ? (
          <div className="locked-card"><span className="lock-icon">✓</span><div><strong>Your prediction is locked</strong><p>{own.bucket}{own.points !== null ? ` · ${own.points} points` : " · waiting for over to finish"}</p></div></div>
        ) : open ? (
          user ? (
            <form className="prediction-form" onSubmit={onSubmit}>
              <fieldset>
                <legend className="sr-only">Select a run range</legend>
                {["0-5", "6-10", "11+"].map((bucket, index) => (
                  <label className="bucket-option" key={bucket}>
                    <input type="radio" name="bucket" value={bucket} defaultChecked={index === 1} />
                    <span><strong>{bucket}</strong><small>{index === 0 ? "Quiet over" : index === 1 ? "Steady scoring" : "Big over"}</small></span>
                  </label>
                ))}
              </fieldset>
              <button className="button button-primary button-full">Lock my prediction</button>
            </form>
          ) : (
            <div className="login-prompt"><p>Sign in to make a prediction and save your points.</p><button className="button button-primary" onClick={onSignIn}>Sign in to predict</button></div>
          )
        ) : (
          <div className="locked-card"><span className="lock-icon">⌑</span><div><strong>This over is locked</strong><p>Predictions open before the next over begins.</p></div></div>
        )}
        {message && <p className="form-feedback" role="status">{message}</p>}
      </section>
      <section className="panel">
        <div className="panel-heading"><div><p className="eyebrow">Scoring</p><h2>How points work</h2></div></div>
        <div className="scoring-row"><span>Exact bucket</span><strong>+10</strong></div>
        <div className="scoring-row"><span>Adjacent bucket</span><strong>+3</strong></div>
        <div className="scoring-row"><span>Other result</span><strong>0</strong></div>
        <p className="muted-copy small-copy">Your prediction is saved once per over. Completed-over points update on your leaderboard.</p>
      </section>
      <section className="panel span-two">
        <div className="panel-heading"><div><p className="eyebrow">Your history</p><h2>Recent predictions</h2></div></div>
        {predictions.length ? (
          <div className="history-list">{predictions.slice(0, 12).map(item => (
            <div className="history-item" key={item.id}><span>Innings {item.innings} · Over {item.over}</span><strong>{item.bucket}</strong><span>{item.points === null ? "Pending" : `${item.points} pts`}</span></div>
          ))}</div>
        ) : <div className="empty-inline">Your predictions will appear here.</div>}
      </section>
    </div>
  );
}

function Leaderboard({ entries, currentUserRank, onRetry }) {
  return (
    <div className="content-stack">
      <section className="leaderboard-hero">
        <div><p className="eyebrow">Fan competition</p><h2>Think you know cricket?</h2><p>Every over is a chance to move up.</p></div>
        <div className="leaderboard-trophy">#<strong>{currentUserRank || "—"}</strong><small>Your rank</small></div>
      </section>
      <section className="panel">
        <div className="panel-heading"><div><p className="eyebrow">Live standings</p><h2>Leaderboard</h2></div><span className="live-tag"><span className="status-dot online" /> Updated live</span></div>
        {entries.length ? (
          <div className="leaderboard-list">
            {entries.map((entry, index) => (
              <div className={`leader-row ${index === 0 ? "first-place" : ""}`} key={entry.userId}>
                <span className="leader-rank">{String(entry.rank).padStart(2, "0")}</span>
                <span className="avatar">{initials(entry.name)}</span>
                <span className="leader-name"><strong>{entry.name}</strong><small>{entry.exactPredictions} exact · {entry.completedPredictions} scored</small></span>
                <strong className="leader-points">{entry.points}<small> pts</small></strong>
              </div>
            ))}
          </div>
        ) : <EmptyPanel title="No predictions scored yet" text="The leaderboard will appear after the first over is complete." onRetry={onRetry} />}
      </section>
    </div>
  );
}

function FanZone({ messages, value, onChange, onSubmit, notice, noticeType = "info", connection, user, onSignIn, onEnableNotifications, pushNotice }) {
  const permissionLabel = typeof Notification !== "undefined"
    ? Notification.permission === "granted"
      ? "Browser alerts allowed"
      : Notification.permission === "denied"
        ? "Browser alerts blocked in settings"
        : "Permission not yet requested"
    : "Push alerts unavailable";

  return (
    <div className="two-column fan-zone">
      <section className="panel chat-panel">
        <div className="panel-heading"><div><p className="eyebrow">Fan zone</p><h2>Match day, together</h2></div><span className={`connection-pill ${connection}`}><span className={`status-dot ${connection === "live" ? "online" : connection}`} />{connectionLabel(connection)}</span></div>
        <div className="chat-stream" aria-live="polite" aria-label="Live fan messages">
          {messages.length ? messages.map(message => (
            <article className="chat-message" key={message.id}>
              <span className="avatar">{initials(message.user_name || message.userName)}</span>
              <div><div className="chat-meta"><strong>{message.user_name || message.userName}</strong><time>{clockText(message.created_at || message.createdAt)}</time></div><p>{message.text}</p></div>
            </article>
          )) : <div className="empty-inline">No messages yet. Start the conversation.</div>}
        </div>
        {user ? (
          <>
            <div className="emoji-bar" role="group" aria-label="Quick reactions">
              {CHAT_EMOJIS.map(emoji => (
                <button
                  key={emoji}
                  type="button"
                  className="emoji-button"
                  onClick={() => onChange(previous => `${previous}${emoji}`.slice(0, 500))}
                  aria-label={`Insert ${emoji}`}
                >{emoji}</button>
              ))}
            </div>
            <form className="chat-form" onSubmit={onSubmit}>
              <label className="sr-only" htmlFor="chat-message">Write a fan message</label>
              <input id="chat-message" value={value} onChange={event => onChange(event.target.value)} maxLength="500" placeholder="Say something for the fans…" />
              <button className="send-button" aria-label="Send message" disabled={!value.trim()}>Send <span aria-hidden="true">→</span></button>
            </form>
          </>
        ) : (
          <div className="login-prompt"><p>Sign in to join the chat.</p><button className="button button-primary" onClick={onSignIn}>Sign in</button></div>
        )}
        {notice && (
          <p
            className={`form-feedback ${noticeType === "error" ? "is-error" : noticeType === "warning" ? "is-warning" : ""}`}
            role={noticeType === "error" || noticeType === "warning" ? "alert" : "status"}
          >{notice}</p>
        )}
      </section>
      <aside className="content-stack">
        <section className="panel">
          <span className="notification-icon" aria-hidden="true">!</span>
          <p className="eyebrow">Never miss a moment</p>
          <h2>Wicket alerts</h2>
          <p className="muted-copy">Get a browser notification when a wicket falls. You can change permissions in your browser settings.</p>
          <p className="permission-state">{permissionLabel}</p>
          <button className="button button-outline button-full" onClick={onEnableNotifications}>Enable notifications</button>
          {pushNotice && <p className="form-feedback" role="status">{pushNotice}</p>}
        </section>
        <section className="panel moderation-note"><span className="status-dot online" /><p>Messages are moderated automatically and limited to 5 per 10 seconds to keep the conversation welcoming.</p></section>
      </aside>
    </div>
  );
}

function AskTheMatch({ question, setQuestion, answers, asking, error, voiceActive, voiceStatus, onSubmit, onVoice }) {
  const answerEndRef = useRef(null);
  const [speakingIndex, setSpeakingIndex] = useState(null);

  useEffect(() => {
    answerEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [answers, asking]);

  function toggleSpeak(index, text) {
    if (!("speechSynthesis" in window)) return;
    if (speakingIndex === index) {
      window.speechSynthesis.cancel();
      setSpeakingIndex(null);
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.onend = () => setSpeakingIndex(null);
    utterance.onerror = () => setSpeakingIndex(null);
    setSpeakingIndex(index);
    window.speechSynthesis.speak(utterance);
  }

  return (
    <div className="ask-layout">
      <section className="panel ask-panel">
        <div className="ask-intro">
          <span className="ai-orb">AI</span>
          <p className="eyebrow">Ask the match</p>
          <h2>Your cricket companion</h2>
          <p>Answers are grounded in the stored match scorecard.</p>
        </div>
        <div className="suggested-questions">
          {["Who is batting?", "What is the current score?", "How many wickets have fallen?", "What is the run rate?"].map(item => (
            <button key={item} type="button" onClick={() => setQuestion(item)}>{item}<span aria-hidden="true">↗</span></button>
          ))}
        </div>
        <div className="answer-stream" aria-live="polite">
          {answers.map((answer, index) => (
            <div className={`answer-bubble ${answer.role}`} key={`${answer.role}-${index}`}>
              <span className="answer-avatar">{answer.role === "fan" ? "You" : "AI"}</span>
              <p>{answer.text}</p>
              {answer.role === "assistant" && "speechSynthesis" in window && (
                <button
                  type="button"
                  className="speak-button"
                  onClick={() => toggleSpeak(index, answer.text)}
                  aria-label={speakingIndex === index ? "Stop reading answer" : "Read answer aloud"}
                >{speakingIndex === index ? "Stop" : "Read aloud"}</button>
              )}
            </div>
          ))}
          {asking && <div className="answer-bubble assistant"><span className="answer-avatar">AI</span><p className="typing-dots">Checking the scorecard<span>.</span><span>.</span><span>.</span></p></div>}
          <div ref={answerEndRef} />
        </div>
        {voiceStatus && <p className="voice-status" role="status">{voiceStatus}</p>}
        {error && <p className="form-error" role="alert">{error}</p>}
        <form className="ask-form" onSubmit={onSubmit}>
          <label className="sr-only" htmlFor="match-question">Ask a question about the match</label>
          <input id="match-question" value={question} onChange={event => setQuestion(event.target.value)} maxLength="500" placeholder="Ask about the score, players or run rate…" />
          <button
            type="button"
            className={`voice-button ${voiceActive ? "recording" : ""}`}
            onClick={onVoice}
            aria-label={voiceActive ? "Stop voice input" : "Ask by voice"}
            aria-pressed={voiceActive}
            title={voiceActive ? "Stop listening" : "Ask by voice"}
          >{voiceActive ? "Stop" : "Mic"}</button>
          <button className="send-button" disabled={asking || !question.trim()} aria-label="Send question">Ask <span aria-hidden="true">→</span></button>
        </form>
        <p className="grounding-note"><span>i</span> Match facts come from stored deliveries. If a stat is not available, the assistant will say so.</p>
      </section>
    </div>
  );
}

function EmptyPanel({ title, text, onRetry }) {
  return (
    <div className="empty-state compact-empty">
      <span className="empty-icon">·</span>
      <h3>{title}</h3>
      <p>{text}</p>
      {onRetry && <button className="text-link" type="button" onClick={onRetry}>Retry loading</button>}
    </div>
  );
}

function decodeVapidKey(key) {
  const padding = "=".repeat((4 - key.length % 4) % 4);
  const base64 = `${key}${padding}`.replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  return Uint8Array.from(raw, character => character.charCodeAt(0));
}

export default App;
