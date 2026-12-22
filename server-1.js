// Simple room-based WebSocket signaling relay for Render / Node.js / local dev.
// Protocol (JSON):
//   Client -> Server: { type: "create"|"join"|"offer"|"answer"|"ice"|"leave", room?: string, payload?: any }
//   Server -> Client: { type: "created"|"joined"|"peer_joined"|"peer_left"|"offer"|"answer"|"ice"|"error", room?: string, payload?: any, message?: string }

const http = require("http");
const { WebSocketServer } = require("ws");

const PORT = process.env.PORT || 8080;
const rooms = new Map(); // roomCode -> Set<WebSocket>

function makeRoomCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return rooms.has(code) ? makeRoomCode() : code;
}

function send(ws, obj) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj));
}

function relayToPeer(ws, obj) {
  const roomCode = ws._roomCode;
  if (!roomCode || !rooms.has(roomCode)) return;
  for (const peer of rooms.get(roomCode)) {
    if (peer !== ws) send(peer, obj);
  }
}

function leaveRoom(ws) {
  const roomCode = ws._roomCode;
  if (!roomCode || !rooms.has(roomCode)) return;
  const peers = rooms.get(roomCode);
  peers.delete(ws);
  ws._roomCode = null;
  for (const peer of peers) send(peer, { type: "peer_left", room: roomCode });
  if (peers.size === 0) rooms.delete(roomCode);
}

const server = http.createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "text/plain" });
  res.end("FunBox WebRTC Signaling Server OK\n");
});

const wss = new WebSocketServer({ server });

wss.on("connection", (ws) => {
  ws._roomCode = null;

  ws.on("message", (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return send(ws, { type: "error", message: "Invalid JSON" });
    }

    const type = String(msg.type || "").toLowerCase();

    if (type === "create") {
      leaveRoom(ws);
      const code = (msg.room && /^[A-Z0-9]{4,8}$/i.test(msg.room))
        ? msg.room.toUpperCase()
        : makeRoomCode();
      if (!rooms.has(code)) rooms.set(code, new Set());
      const peers = rooms.get(code);
      if (peers.size >= 2) {
        return send(ws, { type: "error", message: "Room is full" });
      }
      peers.add(ws);
      ws._roomCode = code;
      send(ws, { type: "created", room: code });
      console.log(`[Room ${code}] Created (${peers.size}/2)`);
    } else if (type === "join") {
      leaveRoom(ws);
      const code = String(msg.room || "").trim().toUpperCase();
      if (!code || !rooms.has(code)) {
        return send(ws, { type: "error", message: `Room ${code || "?"} not found` });
      }
      const peers = rooms.get(code);
      if (peers.size >= 2) {
        return send(ws, { type: "error", message: "Room is full" });
      }
      peers.add(ws);
      ws._roomCode = code;
      send(ws, { type: "joined", room: code });
      relayToPeer(ws, { type: "peer_joined", room: code });
      console.log(`[Room ${code}] Peer joined (${peers.size}/2)`);
    } else if (type === "offer" || type === "answer" || type === "ice") {
      relayToPeer(ws, { type, room: ws._roomCode, payload: msg.payload });
    } else if (type === "leave") {
      leaveRoom(ws);
    }
  });

  ws.on("close", () => leaveRoom(ws));
});

server.listen(PORT, () => {
  console.log(`FunBox WebRTC Signaling listening on ws://0.0.0.0:${PORT}`);
});
