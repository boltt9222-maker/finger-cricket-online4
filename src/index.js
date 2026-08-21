export class GameRoom {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.clients = new Map();

    this.state = {
      status: "waiting",
      players: {},
      names: {},
      toss: {
        caller: 1,
        call: null,
        result: null,
        winner: null,
        choice: null
      },
      innings: 0,
      batting: null,
      bowling: null,
      target: null,
      scores: { 1: 0, 2: 0 },
      wickets: { 1: 0, 2: 0 },
      balls: { 1: 0, 2: 0 },
      pending: {},
      history: { 1: [], 2: [] },
      winner: null,
      reason: null
    };
  }

  async fetch(request) {
    const url = new URL(request.url);

    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Finger Cricket multiplayer room", { status: 200 });
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    server.accept();

    const connectionId = crypto.randomUUID();
    this.clients.set(connectionId, {
      ws: server,
      player: null,
      connectedAt: Date.now()
    });

    server.addEventListener("message", event => {
      try {
        const message = JSON.parse(event.data);
        this.handle(connectionId, message);
      } catch {
        this.send(connectionId, {
          type: "error",
          message: "Invalid request."
        });
      }
    });

    server.addEventListener("close", () => this.disconnect(connectionId));
    server.addEventListener("error", () => this.disconnect(connectionId));

    this.send(connectionId, { type: "connected", connectionId });

    return new Response(null, {
      status: 101,
      webSocket: client
    });
  }

  send(connectionId, payload) {
    const entry = this.clients.get(connectionId);
    if (!entry) return;

    try {
      entry.ws.send(JSON.stringify(payload));
    } catch {
      this.clients.delete(connectionId);
    }
  }

  broadcast(payload) {
    for (const [id] of this.clients) {
      this.send(id, payload);
    }
  }

  broadcastState() {
    this.broadcast({
      type: "state",
      state: this.publicState()
    });
  }

  publicState() {
    return {
      status: this.state.status,
      players: this.state.players,
      names: this.state.names,
      toss: this.state.toss,
      innings: this.state.innings,
      batting: this.state.batting,
      bowling: this.state.bowling,
      target: this.state.target,
      scores: this.state.scores,
      wickets: this.state.wickets,
      balls: this.state.balls,
      pending: {
        1: this.state.pending[1]
          ? { locked: true }
          : null,
        2: this.state.pending[2]
          ? { locked: true }
          : null
      },
      history: this.state.history,
      winner: this.state.winner,
      reason: this.state.reason
    };
  }

  handle(connectionId, message) {
    if (message.type === "join") {
      return this.join(connectionId, message.name);
    }

    const player = this.playerForConnection(connectionId);

    if (!player) {
      return this.send(connectionId, {
        type: "error",
        message: "You are not connected to this room. Please rejoin."
      });
    }

    switch (message.type) {
      case "tossCall":
        return this.tossCall(player, message.call);

      case "tossFlip":
        return this.tossFlip(player);

      case "tossChoice":
        return this.tossChoice(player, message.choice);

      case "number":
        return this.number(player, Number(message.value));

      case "reset":
        return this.reset();

      default:
        return this.send(connectionId, {
          type: "error",
          message: "Unknown action."
        });
    }
  }

  join(connectionId, rawName) {
    const name = String(rawName || "").trim().slice(0, 20);

    if (!name) {
      return this.send(connectionId, {
        type: "error",
        message: "Please enter your name."
      });
    }

    const existingPlayer = this.playerForConnection(connectionId);
    if (existingPlayer) {
      this.send(connectionId, { type: "joined", player: existingPlayer });
      this.broadcastState();
      return;
    }

    // players is keyed by player number:
    // { "1": connectionId, "2": connectionId }
    // The previous version incorrectly inspected the connection IDs,
    // which caused the second device not to receive the correct player slot.
    const occupied = new Set(
      Object.keys(this.state.players).map(Number)
    );

    let player = null;
    if (!occupied.has(1)) player = 1;
    else if (!occupied.has(2)) player = 2;

    if (!player) {
      return this.send(connectionId, {
        type: "error",
        message: "This room is full. Only two players are allowed."
      });
    }

    const entry = this.clients.get(connectionId);
    if (!entry) return;

    entry.player = player;
    this.state.players[player] = connectionId;
    this.state.names[player] = name;

    this.send(connectionId, {
      type: "joined",
      player,
      roomReady: Object.keys(this.state.players).length === 2
    });

    if (Object.keys(this.state.players).length === 2) {
      this.state.status = "toss";
      this.state.toss.caller = 1;

      this.broadcast({
        type: "roomReady",
        message: "Both players are connected. Player 1 chooses Heads or Tails."
      });
    }

    this.broadcastState();
  }

  playerForConnection(connectionId) {
    const entry = this.clients.get(connectionId);
    return entry?.player || null;
  }

  connectionForPlayer(player) {
    return this.state.players[player] || null;
  }

  tossCall(player, call) {
    if (this.state.status !== "toss") return;
    if (player !== 1) {
      return this.send(player === 2 ? this.connectionForPlayer(2) : "", {
        type: "error",
        message: "Player 1 must call the toss."
      });
    }

    if (this.state.toss.result) return;

    const value = String(call).toLowerCase();
    if (!["heads", "tails"].includes(value)) return;

    this.state.toss.call = value;
    this.broadcastState();
  }

  tossFlip(player) {
    if (this.state.status !== "toss") return;
    if (player !== 1) return;
    if (!this.state.toss.call || this.state.toss.result) return;

    const result = Math.random() < 0.5 ? "heads" : "tails";

    this.state.toss.result = result;
    this.state.toss.winner =
      result === this.state.toss.call ? 1 : 2;

    this.broadcast({
      type: "tossResult",
      result,
      winner: this.state.toss.winner
    });

    this.broadcastState();
  }

  tossChoice(player, choice) {
    if (this.state.status !== "toss") return;
    if (player !== this.state.toss.winner) return;
    if (!this.state.toss.result) return;

    const value = String(choice).toLowerCase();
    if (!["bat", "ball"].includes(value)) return;

    this.state.toss.choice = value;

    if (value === "bat") {
      this.state.batting = player;
      this.state.bowling = player === 1 ? 2 : 1;
    } else {
      this.state.bowling = player;
      this.state.batting = player === 1 ? 2 : 1;
    }

    this.state.innings = 1;
    this.state.status = "playing";

    this.broadcast({
      type: "matchStart",
      batting: this.state.batting,
      bowling: this.state.bowling
    });

    this.broadcastState();
  }

  number(player, value) {
    if (this.state.status !== "playing") return;

    if (![1, 2, 3, 4, 5, 6].includes(value)) {
      return this.send(this.connectionForPlayer(player), {
        type: "error",
        message: "Choose a number from 1 to 6."
      });
    }

    if (player !== this.state.batting && player !== this.state.bowling) {
      return;
    }

    if (this.state.pending[player]) return;

    this.state.pending[player] = value;

    this.broadcast({
      type: "numberLocked",
      player
    });

    if (this.state.pending[1] != null && this.state.pending[2] != null) {
      this.resolveBall();
    } else {
      this.broadcastState();
    }
  }

  resolveBall() {
    const batter = this.state.batting;
    const bowler = this.state.bowling;

    const batValue = this.state.pending[batter];
    const bowlValue = this.state.pending[bowler];

    this.state.balls[batter]++;

    if (batValue === bowlValue) {
      this.state.wickets[batter] = 1;
      this.state.history[batter].push("W");

      const score = this.state.scores[batter];

      this.broadcast({
        type: "ballResult",
        kind: "wicket",
        batter,
        value: batValue,
        score
      });

      if (this.state.innings === 1) {
        this.state.target = score;
        this.state.innings = 2;
        this.state.batting = bowler;
        this.state.bowling = batter;
        this.state.pending = {};

        // A target of 0 is immediately impossible to chase by runs,
        // but the second innings still starts so the result is explicit.
        this.broadcastState();
        return;
      }

      const winner = batter === 1 ? 2 : 1;
      this.finish(
        winner,
        `${this.name(batter)} was out. ${this.name(winner)} wins.`
      );
      return;
    }

    this.state.scores[batter] += batValue;
    this.state.history[batter].push(batValue);

    this.broadcast({
      type: "ballResult",
      kind: "runs",
      batter,
      runs: batValue,
      score: this.state.scores[batter]
    });

    if (
      this.state.innings === 2 &&
      this.state.scores[batter] >= this.state.target
    ) {
      this.finish(
        batter,
        `${this.name(batter)} reached the target of ${this.state.target}.`
      );
      return;
    }

    this.state.pending = {};
    this.broadcastState();
  }

  name(player) {
    return this.state.names[player] || `Player ${player}`;
  }

  finish(winner, reason) {
    this.state.winner = winner;
    this.state.reason = reason;
    this.state.status = "finished";
    this.state.pending = {};

    this.broadcast({
      type: "matchFinished",
      winner,
      reason
    });

    this.broadcastState();
  }

  disconnect(connectionId) {
    const entry = this.clients.get(connectionId);
    if (!entry) return;

    const player = entry.player;
    this.clients.delete(connectionId);

    if (!player) return;

    // Keep the player slot for a short reconnection window.
    // The browser can reconnect without creating a third player.
    this.broadcast({
      type: "opponentDisconnected",
      player
    });
  }

  reset() {
    const names = { ...this.state.names };

    this.state = {
      status: "waiting",
      players: {},
      names,
      toss: {
        caller: 1,
        call: null,
        result: null,
        winner: null,
        choice: null
      },
      innings: 0,
      batting: null,
      bowling: null,
      target: null,
      scores: { 1: 0, 2: 0 },
      wickets: { 1: 0, 2: 0 },
      balls: { 1: 0, 2: 0 },
      pending: {},
      history: { 1: [], 2: [] },
      winner: null,
      reason: null
    };

    this.broadcastState();
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/room/")) {
      const room = url.pathname
        .split("/")[2]
        ?.toUpperCase()
        .replace(/[^A-Z0-9]/g, "");

      if (!room || room.length < 4) {
        return new Response("Invalid room code.", { status: 400 });
      }

      const id = env.ROOMS.idFromName(room);
      const stub = env.ROOMS.get(id);

      return stub.fetch(
        new Request(url.origin + "/ws", request)
      );
    }

    return env.ASSETS.fetch(request);
  }
};
