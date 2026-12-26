import { seedDemoMatch } from "./seed.js";
import { simulateBall } from "../services/match.service.js";

let timer = null;
let running = false;

export async function startSimulator() {
  if (running) return;

  await seedDemoMatch();

  running = true;

  console.log("Live cricket simulator started");

  timer = setInterval(async () => {
    try {
      const ball = await simulateBall("demo");

      if (ball) {
        console.log(
          `Ball #${ball.seq}: ${ball.total_runs} runs`
        );
      }
    } catch (error) {
      console.error("Simulator error:", error.message);
    }
  }, 2000);
}

export function stopSimulator() {
  if (timer) clearInterval(timer);
  running = false;
}