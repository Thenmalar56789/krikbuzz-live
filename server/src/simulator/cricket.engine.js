const random = (max) => Math.floor(Math.random() * max);

export function generateDelivery() {
  const value = Math.random();

  if (value < 0.04) {
    return {
      runs: 0,
      extras: 1,
      extraType: "wide",
      wicket: false,
      wicketType: null,
      legal: false
    };
  }

  if (value < 0.07) {
    return {
      runs: 0,
      extras: 1,
      extraType: "no_ball",
      wicket: false,
      wicketType: null,
      legal: false
    };
  }

  if (value < 0.10) {
    return {
      runs: 0,
      extras: 0,
      extraType: null,
      wicket: true,
      wicketType: "bowled",
      legal: true
    };
  }

  const runs = [0, 0, 1, 1, 2, 3, 4, 6][random(8)];

  return {
    runs,
    extras: 0,
    extraType: null,
    wicket: false,
    wicketType: null,
    legal: true
  };
}

export function calculateScore(balls) {
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;

  for (const ball of balls) {
    runs += ball.total_runs;
    if (ball.wicket) wickets++;
    if (ball.is_legal) legalBalls++;
  }

  return {
    runs,
    wickets,
    legalBalls,
    overs: `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`,
    runRate: legalBalls
      ? Number((runs / (legalBalls / 6)).toFixed(2))
      : 0
  };
}