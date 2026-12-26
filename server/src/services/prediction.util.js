const buckets = ["0-5", "6-10", "11+"];

export function bucketForRuns(runs) {
  if (runs <= 5) return "0-5";
  if (runs <= 10) return "6-10";
  return "11+";
}

export function scorePrediction(predictedBucket, actualRuns) {
  const actualBucket = bucketForRuns(actualRuns);
  const predictedIndex = buckets.indexOf(predictedBucket);
  const actualIndex = buckets.indexOf(actualBucket);

  if (predictedIndex === actualIndex) return 10;
  if (Math.abs(predictedIndex - actualIndex) === 1) return 3;
  return 0;
}

export function oversFromLegalBalls(legalBalls) {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

export function runRate(runs, legalBalls) {
  return legalBalls
    ? Number((runs / (legalBalls / 6)).toFixed(2))
    : 0;
}
