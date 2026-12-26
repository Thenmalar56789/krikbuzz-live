import WebSocket from "ws";

const CLIENTS = 50;
const DURATION = 30000;

const latestResponse = await fetch(
  "http://localhost:5000/api/matches/demo/balls?since=0"
);

const latestData = await latestResponse.json();

const startSeq = Math.max(
  0,
  ...latestData.balls.map(b => Number(b.seq))
);

console.log(`Starting from sequence ${startSeq}`);
console.log(`Connecting ${CLIENTS} clients...`);

const clients = [];

for (let i = 0; i < CLIENTS; i++) {
  const client = {
    ws: new WebSocket(
      `ws://localhost:5000/ws?matchId=demo&since=${startSeq}`
    ),
    sequences: [],
    connected: false,
    errors: 0
  };

  client.ws.on("message", message => {
    const data = JSON.parse(message.toString());

    if (data.type === "connected") {
      client.connected = true;
    }

    if (data.type === "ball") {
      client.sequences.push(Number(data.seq));
    }
  });

  client.ws.on("error", () => client.errors++);

  clients.push(client);
}

await new Promise(resolve => setTimeout(resolve, 3000));

console.log(
  "Connected:",
  clients.filter(c => c.connected).length,
  "/",
  CLIENTS
);

await new Promise(resolve => setTimeout(resolve, DURATION));

const allSequences = clients.map(c => c.sequences);

const reference = allSequences[0] || [];

const results = clients.map((client, index) => ({
  client: index + 1,
  received: client.sequences.length,
  gaps: client.sequences.some(
    (seq, i, arr) => i > 0 && seq !== arr[i - 1] + 1
  ),
  errors: client.errors
}));

const identical = allSequences.every(
  seq => JSON.stringify(seq) === JSON.stringify(reference)
);

console.table(results);

console.log("\n========== LOAD TEST RESULTS ==========");
console.log("Total clients:", CLIENTS);
console.log("Connected:", clients.filter(c => c.connected).length);
console.log("Identical delivery sequences:", identical);
console.log("Reference deliveries:", reference.length);
console.log("Missing sequence gaps:", results.filter(r => r.gaps).length);
console.log("Errors:", results.reduce((s, r) => s + r.errors, 0));

clients.forEach(c => c.ws.close());