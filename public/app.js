let ws = null;
let player = null;
let roomCode = "";
let myName = "";
let sound = true;
let tossTimer = null;
let singleDevice = false;
let localState = null;
let localPlayers = {
  1: "Player 1",
  2: "Player 2"
};

const $ = id => document.getElementById(id);

function show(id) {
  document.querySelectorAll(".screen").forEach(s => s.classList.remove("active"));
  $(id).classList.add("active");
}

function wsUrl(code) {
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${location.host}/room/${encodeURIComponent(code)}/ws`;
}

function connect(code, name) {
  roomCode = code;
  myName = name;

  if (ws) {
    try { ws.close(); } catch {}
    ws = null;
  }

  ws = new WebSocket(wsUrl(code));

  ws.onopen = () => {
    setConnection(true);
    send({ type: "join", name });
  };

  ws.onmessage = event => {
    try {
      handle(JSON.parse(event.data));
    } catch {
      setHomeError("Received an invalid server message.");
    }
  };

  ws.onerror = () => {
    setConnection(false);
  };

  ws.onclose = () => {
    setConnection(false);
    if ($("game").classList.contains("active")) {
      $("comment").textContent = "🔴 Connection lost. Refresh and rejoin the room.";
    }
  };
}

function send(message) {
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    setHomeError("Not connected to the game server.");
    return false;
  }

  ws.send(JSON.stringify(message));
  return true;
}

function randomCode() {
  return Math.random().toString(36).slice(2, 8).toUpperCase();
}

function getName(fallback) {
  return ($("name").value.trim() || fallback).slice(0, 20);
}

$("singleBtn").onclick = () => {
  singleDevice = true;
  const name = getName("Player 1");
  localPlayers[1] = name;
  localPlayers[2] = "Player 2";

  localState = {
    status: "toss",
    players: {1: true, 2: true},
    names: {...localPlayers},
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
    scores: {1: 0, 2: 0},
    wickets: {1: 0, 2: 0},
    balls: {1: 0, 2: 0},
    pending: {},
    history: {1: [], 2: []},
    winner: null,
    reason: null
  };

  player = 1;
  $("code").textContent = "LOCAL";
  $("lobbyText").textContent = "Both players are ready on this device.";
  show("toss");
  render(localState);
};

$("createBtn").onclick = () => {
  const code = randomCode();
  $("code").textContent = code;
  $("lobbyText").textContent = "Connecting to room...";
  show("lobby");
  connect(code, getName("Player 1"));
};

$("joinBtn").onclick = () => {
  const code = $("room").value.trim().toUpperCase();

  if (code.length < 4) {
    setHomeError("Enter a valid room code.");
    return;
  }

  $("code").textContent = code;
  $("lobbyText").textContent = "Connecting to room...";
  show("lobby");
  connect(code, getName("Player 2"));
};

$("copyBtn").onclick = async () => {
  try {
    await navigator.clipboard.writeText(roomCode);
    $("lobbyText").textContent = "Room code copied! Share it with Player 2.";
  } catch {
    $("lobbyText").textContent = `Room code: ${roomCode}`;
  }
};

$("lobbyExit").onclick = exitToHome;
$("tossExit").onclick = exitToHome;
$("gameExit").onclick = exitToHome;

$("homeBtn").onclick = exitToHome;

$("newGameBtn").onclick = () => {
  if (send({ type: "reset" })) {
    $("comment").textContent = "Waiting...";
  }
};

document.querySelectorAll(".tossChoice").forEach(button => {
  button.onclick = () => {
    if (singleDevice) {
      localState.toss.call = button.dataset.call;
      render(localState);
      return;
    }

    send({
      type: "tossCall",
      call: button.dataset.call
    });
  };
});

$("flipBtn").onclick = () => {
  if ($("flipBtn").disabled) return;

  $("flipBtn").disabled = true;
  startCoinAnimation();

  if (singleDevice) {
    const result = Math.random() < 0.5 ? "heads" : "tails";
    localState.toss.result = result;
    localState.toss.winner =
      result === localState.toss.call ? 1 : 2;

    setTimeout(() => {
      showTossResult(result, localState.toss.winner);
    }, 1850);
  } else {
    send({ type: "tossFlip" });
  }

  // Safety: the animation always stops, even if a delayed server message arrives.
  clearTimeout(tossTimer);
  tossTimer = setTimeout(() => {
    stopCoinAnimation();
  }, 2200);
};

document.querySelectorAll("[data-choice]").forEach(button => {
  button.onclick = () => {
    if (singleDevice) {
      const winner = localState.toss.winner;
      const choice = button.dataset.choice;

      if (choice === "bat") {
        localState.batting = winner;
        localState.bowling = winner === 1 ? 2 : 1;
      } else {
        localState.bowling = winner;
        localState.batting = winner === 1 ? 2 : 1;
      }

      localState.innings = 1;
      localState.status = "playing";
      localState.pending = {};
      $("batBallArea").classList.add("hidden");
      render(localState);
      return;
    }

    send({
      type: "tossChoice",
      choice: button.dataset.choice
    });
    $("batBallArea").classList.add("hidden");
  };
});

$("soundBtn").onclick = () => {
  sound = !sound;
  $("soundBtn").textContent = sound ? "🔊" : "🔇";
};

function handle(message) {
  if (message.type === "connected") return;

  if (message.type === "joined") {
    player = Number(message.player);
    updatePlayerStatus({
      players: { [player]: true },
      names: { [player]: myName }
    });
    $("lobbyText").textContent =
      player === 1
        ? "You are Player 1. Waiting for Player 2..."
        : "You are Player 2. Waiting for Player 1...";
    return;
  }

  if (message.type === "roomReady") {
    $("lobbyText").textContent = "Both players connected! Starting toss...";
    return;
  }

  if (message.type === "numberLocked") {
    if (message.player !== player) {
      $("comment").textContent = "Opponent has locked their number.";
    }
    return;
  }

  if (message.type === "tossResult") {
    showTossResult(message.result, message.winner);
    return;
  }

  if (message.type === "ballResult") {
    if (message.kind === "wicket") {
      $("comment").textContent =
        `💥 WICKET! Same number (${message.value}).`;
      playSound(160, 0.18);
      flash("💥");
    } else {
      $("comment").textContent =
        `🏏 ${message.runs} run${message.runs === 1 ? "" : "s"}!`;
      playSound(500, 0.08);
    }
    return;
  }

  if (message.type === "matchFinished") {
    playSound(700, 0.2);
    return;
  }

  if (message.type === "opponentDisconnected") {
    setConnection(false);
    if ($("game").classList.contains("active")) {
      $("comment").textContent =
        "🔴 Opponent disconnected. Rejoin the room to continue.";
    } else {
      $("lobbyText").textContent =
        "🔴 Opponent disconnected. Waiting for them to rejoin.";
    }
    return;
  }

  if (message.type === "error") {
    setHomeError(message.message);
    alert(message.message);
    return;
  }

  if (message.type === "state") {
    render(message.state);
  }
}

function render(state) {
  updatePlayerStatus(state);

  if (state.status === "waiting") {
    show("lobby");

    const count = Object.keys(state.players || {}).length;
    $("lobbyText").textContent =
      count >= 2
        ? "Both players are connected."
        : "Waiting for Player 2...";

    return;
  }

  if (state.status === "toss") {
    show("toss");
    renderToss(state);
    return;
  }

  if (state.status === "playing") {
    show("game");
    renderGame(state);
    return;
  }

  if (state.status === "finished") {
    show("result");
    renderResult(state);
  }
}

function renderToss(state) {
  const toss = state.toss;

  $("callArea").classList.toggle(
    "hidden",
    !(player === 1 && !toss.call && !toss.result)
  );

  $("flipBtn").classList.toggle(
    "hidden",
    !(player === 1 && toss.call && !toss.result)
  );

  if (!toss.call) {
    $("tossText").textContent =
      player === 1
        ? "Player 1: choose Heads or Tails."
        : "Waiting for Player 1 to call Heads or Tails.";
  } else if (!toss.result) {
    $("tossText").textContent =
      `Player 1 called ${toss.call.toUpperCase()}. Ready to flip the coin.`;
  }

  if (toss.result) {
    showTossResult(toss.result, toss.winner);
  }
}

function showTossResult(result, winner) {
  stopCoinAnimation();

  $("callArea").classList.add("hidden");
  $("flipBtn").classList.add("hidden");
  $("tossResult").classList.remove("hidden");

  $("coinResult").textContent =
    result === "heads" ? "🪙 HEADS" : "🪙 TAILS";

  $("tossWinner").textContent =
    `Player ${winner} won the toss.`;

  $("tossText").textContent =
    player === winner
      ? "Choose whether you want to BAT or BALL."
      : `Waiting for Player ${winner} to choose BAT or BALL.`;

  $("batBallArea").classList.toggle("hidden", player !== winner);
}

function startCoinAnimation() {
  const coin = $("coin");

  coin.classList.remove("hidden");
  coin.classList.remove("flipping");

  // Force browser reflow so repeated tosses animate correctly.
  void coin.offsetWidth;

  coin.classList.add("flipping");
  $("tossResult").classList.add("hidden");
  $("tossText").textContent = "🪙 Coin is flipping...";
}

function stopCoinAnimation() {
  clearTimeout(tossTimer);
  $("coin").classList.remove("flipping");
}

function renderGame(state) {
  const batter = state.batting;
  const bowler = state.bowling;

  $("innings").textContent =
    state.innings === 1 ? "1ST INNINGS" : "2ND INNINGS";

  $("batter").textContent =
    state.names[batter] || `Player ${batter}`;

  $("bowler").textContent =
    state.names[bowler] || `Player ${bowler}`;

  $("score").textContent = state.scores[batter];
  $("wicket").textContent = state.wickets[batter];

  $("target").textContent =
    state.innings === 2
      ? `TARGET: ${state.target}`
      : "";

  $("need").textContent =
    state.innings === 2
      ? `NEED: ${Math.max(0, state.target - state.scores[batter])}`
      : "";

  const myTurn = player === batter || player === bowler;
  const myLocked = !!state.pending?.[player];

  if (singleDevice) {
    if (state.pending?.[batter] == null) {
      $("turn").textContent = `🏏 ${state.names[batter]} — choose batting number`;
    } else {
      $("turn").textContent = `🎯 ${state.names[bowler]} — choose bowling number`;
    }
  } else if (myLocked) {
    $("turn").textContent = "✅ Your number is locked. Waiting...";
  } else if (myTurn) {
    $("turn").textContent =
      player === batter
        ? "🏏 Choose your batting number"
        : "🎯 Choose your bowling number";
  } else {
    $("turn").textContent = "Waiting...";
  }

  renderNumbers(singleDevice ? true : (myTurn && !myLocked));
  renderHistory(state);
}

function localNumber(value) {
  if (!localState || localState.status !== "playing") return;

  const batter = localState.batting;
  const bowler = localState.bowling;

  // Pass-and-play: first tap belongs to the batter, second tap to the bowler.
  if (localState.pending[batter] == null) {
    localState.pending[batter] = value;
    $("turn").textContent =
      `${localState.names[batter]} locked ${value}. Now ${localState.names[bowler]} bowls.`;
    renderGame(localState);
    return;
  }

  if (localState.pending[bowler] == null) {
    localState.pending[bowler] = value;
    resolveLocalBall();
  }
}

function resolveLocalBall() {
  const batter = localState.batting;
  const bowler = localState.bowling;
  const batValue = localState.pending[batter];
  const bowlValue = localState.pending[bowler];

  localState.balls[batter]++;

  if (batValue === bowlValue) {
    localState.wickets[batter] = 1;
    localState.history[batter].push("W");
    localState.comment = "💥 WICKET! Same number.";

    if (localState.innings === 1) {
      localState.target = localState.scores[batter];
      localState.innings = 2;
      localState.batting = bowler;
      localState.bowling = batter;
      localState.pending = {};
      render(localState);
      return;
    }

    const winner = batter === 1 ? 2 : 1;
    finishLocal(winner, `${localState.names[batter]} was out. ${localState.names[winner]} wins.`);
    return;
  }

  localState.scores[batter] += batValue;
  localState.history[batter].push(batValue);
  localState.pending = {};

  if (
    localState.innings === 2 &&
    localState.scores[batter] >= localState.target
  ) {
    finishLocal(
      batter,
      `${localState.names[batter]} reached the target of ${localState.target}.`
    );
    return;
  }

  render(localState);
}

function finishLocal(winner, reason) {
  localState.status = "finished";
  localState.winner = winner;
  localState.reason = reason;
  localState.pending = {};
  render(localState);
  playSound(700, 0.2);
  flash("🏆 WINNER!");
}

function renderNumbers(enabled) {
  const container = $("nums");
  container.innerHTML = "";

  if (!enabled) return;

  for (let i = 1; i <= 6; i++) {
    const button = document.createElement("button");
    button.textContent = i;
    button.onclick = () => {
      if (!send({ type: "number", value: i })) return;
      [...container.querySelectorAll("button")].forEach(b => {
        b.disabled = true;
      });
    };
    container.appendChild(button);
  }
}

function renderHistory(state) {
  const history = state.history?.[state.batting] || [];

  $("history").innerHTML = history.map(value => `
    <span class="ballitem ${value === "W" ? "w" : ""}">
      ${value}
    </span>
  `).join("");
}

function renderResult(state) {
  const winnerName =
    state.names[state.winner] || `Player ${state.winner}`;

  $("winner").textContent = `${winnerName} WINS!`;
  $("reason").textContent = state.reason || "";

  $("final").innerHTML = `
    <div>Player 1: <b>${state.scores[1]}/${state.wickets[1]}</b></div>
    <div>Player 2: <b>${state.scores[2]}/${state.wickets[2]}</b></div>
  `;

  $("trophy").textContent = "🏆";
}

function updatePlayerStatus(state) {
  const players = state?.players || {};

  $("p1Status").textContent =
    players[1] ? `🟢 ${state?.names?.[1] || "Player 1"}` : "⚪ Player 1";

  $("p2Status").textContent =
    players[2] ? `🟢 ${state?.names?.[2] || "Player 2"}` : "⚪ Player 2";
}

function setConnection(connected) {
  $("connectionStatus").textContent =
    connected ? "🟢 Connected" : "🔴 Disconnected";
}

function setHomeError(message) {
  $("homeError").textContent = message || "";
}

function exitToHome() {
  if (ws) {
    try { ws.close(); } catch {}
  }

  ws = null;
  player = null;
  roomCode = "";
  singleDevice = false;
  localState = null;
  clearTimeout(tossTimer);

  stopCoinAnimation();
  $("homeError").textContent = "";
  show("home");
}

function flash(text) {
  const old = $("comment").textContent;
  $("comment").textContent = text;

  setTimeout(() => {
    if ($("comment").textContent === text) {
      $("comment").textContent = old;
    }
  }, 900);
}

function playSound(frequency, duration) {
  if (!sound) return;

  try {
    const AudioContextClass =
      window.AudioContext || window.webkitAudioContext;

    if (!AudioContextClass) return;

    const context = new AudioContextClass();
    const oscillator = context.createOscillator();
    const gain = context.createGain();

    oscillator.frequency.value = frequency;
    gain.gain.value = 0.04;

    oscillator.connect(gain);
    gain.connect(context.destination);

    oscillator.start();
    oscillator.stop(context.currentTime + duration);
  } catch {}
}
