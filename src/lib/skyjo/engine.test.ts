import assert from "node:assert/strict";

import { stepBot, suggest } from "./bots.ts";
import { DISTRIBUTION, GRID_SIZE } from "./cards.ts";
import {
  applyAction,
  canDraw,
  createRoom,
  dismissPlayer,
  joinRoom,
  pickStarter,
  project,
} from "./engine.ts";
import type { Card, Player, Room, Slot } from "./types.ts";

const host = "host";

function card(id: string, value: number): Card {
  return { id, value };
}

function up(id: string, value: number): Slot {
  return { id, value, faceUp: true };
}

function down(id: string, value: number): Slot {
  return { id, value, faceUp: false };
}

function player(id: string, grid: Slot[], extra: Partial<Player> = {}): Player {
  return {
    id,
    name: id,
    isBot: false,
    total: 0,
    grid,
    ...extra,
  };
}

function room(partial: Partial<Room> & Pick<Room, "players" | "phase">): Room {
  return {
    code: "TEST",
    hostId: host,
    revision: 1,
    seq: 100,
    deck: [],
    discard: [],
    current: 0,
    round: 1,
    closerId: null,
    pending: [],
    lastRound: false,
    summary: null,
    uncovered: [],
    exchange: null,
    placed: null,
    lastEvent: "",
    feed: [],
    ...partial,
  };
}

function zeros(count: number, faceUp = true): Slot[] {
  return Array.from({ length: count }, (_, index) =>
    faceUp ? up(`z${index}`, 0) : down(`z${index}`, 0)
  );
}

const failures: string[] = [];

function test(name: string, run: () => void) {
  try {
    run();
    console.log(`ok ${name}`);
  } catch (error) {
    failures.push(name);
    console.error(`fail ${name}`);
    console.error(error);
  }
}

test("le paquet contient 150 cartes avec la bonne répartition", () => {
  let state = createRoom({ code: "ABCD", hostId: host, hostName: "Sam" });
  state = applyAction(state, host, { type: "add-bot" }).state;
  state.players[0]!.isBot = true;
  const started = applyAction(state, host, { type: "start" }, () => 0.1);
  assert.equal(started.ok, true);
  const cards = [
    ...started.state.deck,
    ...started.state.discard,
    ...started.state.players.flatMap((entry) =>
      entry.grid.flatMap((slot) => (slot ? [slot] : []))
    ),
  ];
  assert.equal(cards.length, 150);
  for (const [value, count] of DISTRIBUTION) {
    assert.equal(cards.filter((entry) => entry.value === value).length, count);
  }
  assert.equal(started.state.deck.length, 150 - GRID_SIZE * 2 - 1);
  assert.equal(started.state.phase.kind, "opening");
});

test("le premier joueur est la plus forte somme visible", () => {
  const players = [
    player("a", [up("a1", 12), up("a2", -2), ...zeros(10)]),
    player("b", [up("b1", 4), up("b2", 2), ...zeros(10)]),
  ];
  assert.equal(pickStarter(players), 0);
  assert.equal(sumVisible(players[0]!), 10);
  assert.equal(sumVisible(players[1]!), 6);
});

test("une colonne identique part sur la défausse après la carte échangée", () => {
  const grid: Slot[] = [
    up("a", 5),
    up("b", 1),
    up("c", 2),
    up("d", 3),
    up("e", 5),
    up("f", 4),
    up("g", 6),
    up("h", 7),
    down("i", 9),
    up("j", 8),
    up("k", 10),
    up("l", 11),
  ];
  const state = room({
    players: [player(host, grid)],
    phase: { kind: "choose" },
    discard: [card("d", 5)],
    current: 0,
  });
  const taken = applyAction(state, host, { type: "take-discard" });
  assert.equal(taken.ok, true);
  assert.equal(taken.state.phase.kind, "hold");
  const refused = applyAction(taken.state, host, { type: "discard-drawn" });
  assert.equal(refused.ok, false);
  const swapped = applyAction(taken.state, host, { type: "swap", index: 8 });
  assert.equal(swapped.ok, true);
  assert.deepEqual(
    swapped.state.discard.map((entry) => entry.value),
    [9, 5, 5, 5]
  );
  assert.equal(swapped.state.players[0]?.grid[0], null);
  assert.equal(swapped.state.players[0]?.grid[4], null);
  assert.equal(swapped.state.players[0]?.grid[8], null);
  assert.deepEqual(swapped.state.exchange, {
    playerId: host,
    index: 8,
    value: 9,
    hidden: true,
  });
  assert.deepEqual(project(swapped.state, host).exchange, {
    playerId: host,
    index: 8,
    value: 9,
    hidden: true,
  });
  assert.equal(project(swapped.state, "spectateur").exchange?.value, 9);
});

test("on peut encore piocher après avoir pris la défausse", () => {
  const state = room({
    players: [player(host, zeros(12))],
    phase: { kind: "choose" },
    discard: [card("d", 8)],
    deck: [card("p", 3), card("q", 1)],
    current: 0,
  });
  const taken = applyAction(state, host, { type: "take-discard" });
  assert.equal(taken.ok, true);
  assert.equal(project(taken.state, host).actions.draw, true);
  const drawn = applyAction(taken.state, host, { type: "draw" });
  assert.equal(drawn.ok, true);
  assert.equal(drawn.state.phase.kind, "hold");
  if (drawn.state.phase.kind !== "hold") return;
  assert.equal(drawn.state.phase.fromDeck, true);
  assert.equal(drawn.state.phase.card.value, 1);
  assert.deepEqual(
    drawn.state.discard.map((entry) => entry.value),
    [8]
  );
  assert.equal(project(drawn.state, host).actions.draw, false);
});

test("une ligne identique reste en jeu", () => {
  const grid = zeros(12, false);
  grid[0] = up("r0", 4);
  grid[1] = up("r1", 4);
  grid[2] = up("r2", 4);
  grid[3] = up("r3", 1);
  grid[5] = down("h", 8);
  const state = room({
    players: [player(host, grid), player("b", zeros(12))],
    phase: { kind: "flip" },
    current: 0,
    discard: [card("d", 1)],
  });
  const flipped = applyAction(state, host, { type: "flip", index: 5 });
  assert.equal(flipped.ok, true);
  assert.equal(flipped.state.players[0]?.grid[0]?.value, 4);
  assert.equal(flipped.state.players[0]?.grid[1]?.value, 4);
  assert.equal(flipped.state.players[0]?.grid[2]?.value, 4);
});

test("la pioche se reconstitue sans perdre la défausse visible", () => {
  const state = room({
    players: [player(host, zeros(12))],
    phase: { kind: "choose" },
    deck: [],
    discard: [card("a", 1), card("b", 2), card("c", 3)],
  });
  assert.equal(canDraw(state), true);
  const drawn = applyAction(state, host, { type: "draw" }, () => 0);
  assert.equal(drawn.ok, true);
  assert.equal(drawn.state.phase.kind, "hold");
  if (drawn.state.phase.kind !== "hold") return;
  assert.equal(drawn.state.discard.length, 1);
  assert.equal(drawn.state.deck.length, 1);
  assert.equal(drawn.state.deck.length + drawn.state.discard.length + 1, 3);
  const empty = room({
    ...state,
    discard: [card("only", 4)],
  });
  assert.equal(applyAction(empty, host, { type: "draw" }).ok, false);
});

test("les cartes cachées des autres restent masquées", () => {
  const grid = zeros(12, false);
  grid[0] = up("v", 3);
  const state = room({
    players: [player(host, zeros(12)), player("b", grid)],
    phase: { kind: "choose" },
    current: 0,
  });
  const view = project(state, host);
  const opponent = view.players[1]?.grid[1];
  assert.equal(opponent?.faceUp, false);
  assert.equal(opponent?.value, null);
  assert.equal(view.players[1]?.grid[0]?.value, 3);
});

test("le score doublé ne s'applique qu'à un score positif qui n'est pas le plus bas", () => {
  const finisher = player(host, scoreGrid(10));
  const other = player("b", scoreGrid(10));
  const state = room({
    players: [finisher, other],
    phase: { kind: "flip" },
    current: 1,
    closerId: host,
    lastRound: true,
    pending: ["b"],
  });
  other.grid[11] = down("last", 0);
  const ended = applyAction(state, "b", { type: "flip", index: 11 });
  assert.equal(ended.state.phase.kind, "between");
  assert.equal(ended.state.summary?.[0]?.doubled, true);
  assert.equal(ended.state.summary?.[0]?.points, 20);
  assert.equal(ended.state.summary?.[1]?.points, 10);

  const lowest = applyAction(
    room({
      players: [player(host, scoreGrid(4)), player("b", scoreGrid(9))],
      phase: { kind: "flip" },
      current: 1,
      closerId: host,
      lastRound: true,
      pending: ["b"],
    }),
    "b",
    { type: "flip", index: 11 }
  );
  assert.equal(lowest.state.summary?.[0]?.doubled, false);
  assert.equal(lowest.state.summary?.[0]?.points, 4);

  const negative = applyAction(
    room({
      players: [player(host, scoreGrid(-2)), player("b", scoreGrid(-2))],
      phase: { kind: "flip" },
      current: 1,
      closerId: host,
      lastRound: true,
      pending: ["b"],
    }),
    "b",
    { type: "flip", index: 11 }
  );
  assert.equal(negative.state.summary?.[0]?.doubled, false);
  assert.equal(negative.state.summary?.[0]?.points, -2);
});

test("une colonne révélée au décompte ne compte pas", () => {
  const grid = zeros(12);
  grid[0] = down("a", 7);
  grid[4] = down("b", 7);
  grid[8] = down("c", 7);
  const state = room({
    players: [player(host, grid), player("b", scoreGrid(3))],
    phase: { kind: "flip" },
    current: 0,
    closerId: "b",
    lastRound: true,
    pending: [host],
  });
  const ended = applyAction(state, host, { type: "flip", index: 0 });
  assert.equal(ended.state.summary?.[0]?.raw, 0);
  assert.equal(ended.state.players[0]?.grid[0], null);
  assert.deepEqual(
    ended.state.uncovered.map((card) => `${card.playerId}:${card.index}`),
    ["b:11", `${host}:0`, `${host}:4`, `${host}:8`]
  );
});

test("les cartes cachées se retournent joueur par joueur", () => {
  const closer = zeros(12);
  const next = zeros(12);
  next[0] = down("n0", 5);
  next[3] = down("n3", 1);
  const last = zeros(12);
  last[2] = down("l2", 8);
  last[11] = down("l11", 4);
  const ended = applyAction(
    room({
      players: [player(host, closer), player("b", next), player("c", last)],
      phase: { kind: "flip" },
      current: 2,
      closerId: host,
      lastRound: true,
      pending: ["c"],
    }),
    "c",
    { type: "flip", index: 11 }
  );
  assert.deepEqual(
    ended.state.uncovered.map((card) => `${card.playerId}:${card.index}`),
    ["b:0", "b:3", "c:2", "c:11"]
  );
});

test("une carte remplacée au dernier tour n'est pas à retourner", () => {
  const closer = zeros(12);
  closer[0] = down("c0", 8);
  const last = zeros(12);
  last[5] = down("l5", 3);
  last[11] = down("l11", 9);
  const ended = applyAction(
    room({
      players: [player(host, closer), player("b", last)],
      phase: { kind: "hold", card: card("p", 1), fromDeck: true },
      discard: [card("d", 4)],
      current: 1,
      closerId: host,
      lastRound: true,
      pending: ["b"],
    }),
    "b",
    { type: "swap", index: 5 }
  );
  assert.equal(ended.ok, true);
  assert.deepEqual(ended.state.placed, {
    playerId: "b",
    index: 5,
    value: 1,
  });
  assert.equal(ended.state.players[1]?.grid[5]?.value, 1);
  assert.equal(ended.state.players[1]?.grid[5]?.faceUp, true);
  assert.deepEqual(
    ended.state.uncovered.map((entry) => `${entry.playerId}:${entry.index}`),
    [`${host}:0`, "b:11"]
  );
});

test("la partie s'arrête à 100 et le plus petit score gagne", () => {
  const rich = player(host, scoreGrid(15), { total: 90 });
  const poor = player("b", scoreGrid(1), { total: 20 });
  const ended = applyAction(
    room({
      players: [rich, poor],
      phase: { kind: "flip" },
      current: 1,
      closerId: host,
      lastRound: true,
      pending: ["b"],
    }),
    "b",
    { type: "flip", index: 11 }
  );
  assert.equal(ended.state.phase.kind, "over");
  assert.deepEqual(project(ended.state, host).winners, ["b"]);
});

test("l'hôte relance la même table sans recréer le salon", () => {
  const state = room({
    players: [
      player(host, scoreGrid(1), { total: 120 }),
      player("b", scoreGrid(2), { total: 40, isBot: true }),
    ],
    phase: { kind: "over" },
    round: 4,
  });
  const refused = applyAction(state, "b", { type: "rematch" });
  assert.equal(refused.ok, false);
  const again = applyAction(state, host, { type: "rematch" });
  assert.equal(again.ok, true);
  assert.equal(again.state.phase.kind, "lobby");
  assert.equal(again.state.code, state.code);
  assert.equal(again.state.round, 0);
  assert.deepEqual(
    again.state.players.map((entry) => [entry.id, entry.total, entry.isBot]),
    [
      [host, 0, false],
      ["b", 0, true],
    ]
  );
  assert.equal(project(again.state, host).actions.rematch, false);
  assert.equal(project(again.state, host).actions.start, true);
});

test("celui qui a fini la manche commence la suivante", () => {
  let state = createRoom({ code: "NEXT", hostId: host, hostName: "Sam" });
  const joined = joinRoom(state, "bot-2", "Léo");
  state = joined.state;
  state.players.forEach((entry) => {
    entry.isBot = true;
  });
  state.round = 1;
  state.phase = { kind: "between" };
  state.closerId = "bot-2";
  const next = applyAction(state, host, { type: "next-round" }, () => 0.2);
  assert.equal(next.state.round, 2);
  let playing = next.state;
  for (let step = 0; step < 8 && playing.phase.kind === "opening"; step += 1) {
    playing = stepBot(playing, () => 0.2);
  }
  assert.equal(playing.phase.kind, "choose");
  assert.equal(playing.players[playing.current]?.id, "bot-2");
});

test("un bot prend une petite défausse pour couvrir une grosse carte", () => {
  const grid = zeros(12);
  grid[0] = up("high", 12);
  const state = room({
    players: [player("bot", grid, { isBot: true, name: "Léo" })],
    phase: { kind: "choose" },
    discard: [card("d", -2)],
    deck: [card("p", 4)],
    current: 0,
  });
  assert.deepEqual(suggest(state), {
    playerId: "bot",
    action: { type: "take-discard" },
  });
});

test("un bot facile prend une défausse à peine meilleure", () => {
  const grid = zeros(12, false);
  grid[0] = up("seven", 7);
  const state = room({
    players: [player("bot", grid, { isBot: true, botLevel: "easy" })],
    phase: { kind: "choose" },
    discard: [card("d", 6)],
    deck: [card("p", 4)],
    current: 0,
  });
  assert.deepEqual(suggest(state)?.action, { type: "take-discard" });
});

test("un bot normal laisse une défausse trop proche", () => {
  const grid = zeros(12, false);
  grid[0] = up("seven", 7);
  const state = room({
    players: [player("bot", grid, { isBot: true, botLevel: "normal" })],
    phase: { kind: "choose" },
    discard: [card("d", 6)],
    deck: [card("p", 4)],
    current: 0,
  });
  assert.deepEqual(suggest(state)?.action, { type: "draw" });
});

test("un bot difficile prend un 0 pour couvrir un 11", () => {
  const grid = zeros(12, false);
  grid[0] = up("eleven", 11);
  const state = room({
    players: [player("bot", grid, { isBot: true, botLevel: "hard" })],
    phase: { kind: "choose" },
    discard: [card("d", 0)],
    deck: [card("p", 4)],
    current: 0,
  });
  assert.deepEqual(suggest(state)?.action, { type: "take-discard" });
});

test("un bot difficile défausse un 8 qui ne couvre pas assez", () => {
  const grid = zeros(12, false);
  grid[0] = up("nine", 9);
  const state = room({
    players: [player("bot", grid, { isBot: true, botLevel: "hard" })],
    phase: { kind: "hold", card: card("h", 8), fromDeck: true },
    current: 0,
  });
  assert.deepEqual(suggest(state)?.action, { type: "discard-drawn" });
});

test("un bot difficile ignore les cartes cachées", () => {
  const grid = zeros(12, false);
  grid[0] = up("zero", 0);
  grid[1] = down("secret", 12);
  const state = room({
    players: [player("bot", grid, { isBot: true, botLevel: "hard" })],
    phase: { kind: "choose" },
    discard: [card("d", 11)],
    deck: [card("p", 4)],
    current: 0,
  });
  assert.deepEqual(suggest(state)?.action, { type: "draw" });
});

test("un bot difficile couvre une carte visible plutôt que de retourner la dernière", () => {
  const grid = zeros(12);
  grid[0] = down("last", 12);
  grid[1] = up("shown", 3);
  const foe = zeros(12, false);
  foe[0] = up("bad", 12);
  const state = room({
    players: [
      player("bot", grid, { isBot: true, botLevel: "hard" }),
      player("foe", foe),
    ],
    phase: { kind: "hold", card: card("h", 8), fromDeck: true },
    current: 0,
  });
  assert.deepEqual(suggest(state)?.action, { type: "swap", index: 1 });
});

test("un bot difficile ferme quand la pire carte adverse le laisse devant", () => {
  const grid = zeros(12);
  grid[0] = down("last", 9);
  for (let index = 1; index <= 5; index += 1) grid[index] = up(`n${index}`, -2);
  const foe = zeros(12);
  foe[0] = up("high", 12);
  for (let index = 1; index < 12; index += 1) foe[index] = up(`f${index}`, 2);
  const state = room({
    players: [
      player("bot", grid, { isBot: true, botLevel: "hard" }),
      player("foe", foe),
    ],
    phase: { kind: "hold", card: card("h", 0), fromDeck: true },
    current: 0,
  });
  assert.deepEqual(suggest(state)?.action, { type: "swap", index: 0 });
});

test("un bot difficile retourne la dernière seulement si la pire carte le laisse devant", () => {
  const grid = zeros(12);
  grid[0] = down("last", 4);
  for (let index = 1; index <= 8; index += 1) grid[index] = up(`t${index}`, 2);
  const foe = zeros(12);
  foe[0] = up("peak", 12);
  for (let index = 1; index <= 7; index += 1) foe[index] = up(`a${index}`, 4);
  const discard = [
    ...Array.from({ length: 10 }, (_, index) => card(`n${index}`, 9)),
    ...Array.from({ length: 10 }, (_, index) => card(`t${index}`, 10)),
    ...Array.from({ length: 10 }, (_, index) => card(`e${index}`, 11)),
    ...Array.from({ length: 9 }, (_, index) => card(`w${index}`, 12)),
  ];
  const state = room({
    players: [
      player("bot", grid, { isBot: true, botLevel: "hard" }),
      player("foe", foe),
    ],
    phase: { kind: "hold", card: card("held", 12), fromDeck: true },
    discard,
    current: 0,
  });
  assert.deepEqual(suggest(state)?.action, { type: "discard-drawn" });
});

test("un bot difficile ne ferme pas s'il n'est pas devant", () => {
  const grid = zeros(12);
  grid[0] = down("last", 4);
  grid[1] = up("high", 12);
  const foe = zeros(12);
  foe[0] = up("low", 1);
  const state = room({
    players: [
      player("bot", grid, { isBot: true, botLevel: "hard" }),
      player("foe", foe),
    ],
    phase: { kind: "hold", card: card("h", 0), fromDeck: true },
    current: 0,
  });
  assert.deepEqual(suggest(state)?.action, { type: "swap", index: 1 });
});

test("un bot difficile évite de retourner une colonne négative", () => {
  const grid = zeros(12);
  grid[0] = up("a", -1);
  grid[4] = up("b", -1);
  grid[8] = down("c", 9);
  grid[1] = down("d", 2);
  const state = room({
    players: [player("bot", grid, { isBot: true, botLevel: "hard" })],
    phase: { kind: "flip" },
    current: 0,
  });
  assert.deepEqual(suggest(state, () => 0)?.action, { type: "flip", index: 1 });
});

test("un bot extrême ne recouvre pas un 0 caché avec un 5", () => {
  const grid = zeros(12);
  grid[0] = down("good", 0);
  grid[1] = down("bad", 12);
  const state = room({
    players: [player("bot", grid, { isBot: true, botLevel: "extreme" })],
    phase: { kind: "hold", card: card("h", 5), fromDeck: false },
    current: 0,
  });
  assert.deepEqual(suggest(state)?.action, { type: "swap", index: 1 });
});

test("un bot difficile recouvre au hasard quand il doit poser un 5", () => {
  const grid = zeros(12);
  grid[0] = down("good", 0);
  grid[1] = down("bad", 12);
  const state = room({
    players: [player("bot", grid, { isBot: true, botLevel: "hard" })],
    phase: { kind: "hold", card: card("h", 5), fromDeck: false },
    current: 0,
  });
  assert.deepEqual(suggest(state)?.action, { type: "swap", index: 0 });
});

test("un bot extrême défausse un 5 pour retourner son 0", () => {
  const grid = zeros(12);
  grid[0] = down("good", 0);
  grid[2] = down("other", 1);
  const state = room({
    players: [player("bot", grid, { isBot: true, botLevel: "extreme" })],
    phase: { kind: "hold", card: card("h", 5), fromDeck: true },
    current: 0,
  });
  assert.deepEqual(suggest(state)?.action, { type: "discard-drawn" });
});

test("un bot extrême retourne sa plus petite carte cachée", () => {
  const grid = zeros(12).map((slot, index) => up(`u${index}`, 2));
  grid[2] = down("good", 0);
  grid[3] = down("other", 6);
  const state = room({
    players: [player("bot", grid, { isBot: true, botLevel: "extreme" })],
    phase: { kind: "flip" },
    current: 0,
  });
  assert.deepEqual(suggest(state, () => 0)?.action, { type: "flip", index: 2 });
});

test("un bot extrême finit une colonne cachée au lieu de couvrir un 12", () => {
  const grid = zeros(12);
  grid[0] = down("a", 8);
  grid[4] = down("b", 8);
  grid[8] = up("odd", 3);
  grid[1] = up("high", 12);
  const state = room({
    players: [player("bot", grid, { isBot: true, botLevel: "extreme" })],
    phase: { kind: "hold", card: card("h", 8), fromDeck: true },
    current: 0,
  });
  assert.deepEqual(suggest(state)?.action, { type: "swap", index: 8 });
});

test("un bot extrême termine quand sa dernière carte efface la colonne", () => {
  const grid = zeros(12);
  grid[0] = up("a", 8);
  grid[4] = up("b", 8);
  grid[8] = down("c", 8);
  grid[1] = up("high", 12);
  const foe = zeros(12).map((slot, index) => up(`f${index}`, 6));
  const state = room({
    players: [
      player("bot", grid, { isBot: true, botLevel: "extreme" }),
      player("foe", foe),
    ],
    phase: { kind: "hold", card: card("h", 4), fromDeck: true },
    current: 0,
  });
  assert.deepEqual(suggest(state)?.action, { type: "discard-drawn" });
});

test("un bot difficile efface la colonne avant de bloquer", () => {
  const grid = zeros(12);
  grid[0] = up("a", 9);
  grid[4] = up("b", 9);
  grid[8] = down("c", 3);
  const foe = zeros(12, false);
  foe[0] = up("peak", 8);
  const state = room({
    players: [
      player("bot", grid, { isBot: true, botLevel: "hard" }),
      player("foe", foe),
    ],
    phase: { kind: "hold", card: card("h", 9), fromDeck: true },
    current: 0,
  });
  assert.deepEqual(suggest(state)?.action, { type: "swap", index: 8 });
});

test("un bot extrême lâche une grosse colonne ratée", () => {
  const grid = zeros(12);
  grid[0] = up("a", 10);
  grid[4] = up("b", 10);
  grid[8] = up("miss", 2);
  grid[1] = down("h1", 4);
  grid[2] = down("h2", 4);
  const state = room({
    players: [player("bot", grid, { isBot: true, botLevel: "extreme" })],
    phase: { kind: "hold", card: card("h", 4), fromDeck: true },
    current: 0,
  });
  assert.deepEqual(suggest(state)?.action, { type: "swap", index: 0 });
});

test("un bot extrême pioche si la défausse n'est pas petite et qu'une carte faible reste cachée", () => {
  const grid = zeros(12);
  grid[1] = down("low", 1);
  grid[2] = down("high", 12);
  const state = room({
    players: [player("bot", grid, { isBot: true, botLevel: "extreme" })],
    phase: { kind: "choose" },
    discard: [card("d", 4)],
    deck: [card("p", 8)],
    current: 0,
  });
  assert.deepEqual(suggest(state)?.action, { type: "draw" });
});

test("un bot extrême garde une petite défausse même s'il peut encore retourner", () => {
  const grid = zeros(12);
  grid[1] = down("low", 1);
  grid[2] = down("high", 12);
  const state = room({
    players: [player("bot", grid, { isBot: true, botLevel: "extreme" })],
    phase: { kind: "choose" },
    discard: [card("d", 0)],
    deck: [card("p", 8)],
    current: 0,
  });
  assert.deepEqual(suggest(state)?.action, { type: "take-discard" });
});

test("un bot extrême défausse un tirage moyen pour retourner sa carte faible", () => {
  const grid = zeros(12);
  grid[1] = down("low", 1);
  grid[2] = down("high", 12);
  const state = room({
    players: [player("bot", grid, { isBot: true, botLevel: "extreme" })],
    phase: { kind: "hold", card: card("h", 4), fromDeck: true },
    current: 0,
  });
  assert.deepEqual(suggest(state)?.action, { type: "discard-drawn" });
});

test("un bot difficile laisse un 6 de la défausse tant qu'il peut retourner", () => {
  const grid = zeros(12, false);
  grid[0] = up("high", 12);
  const state = room({
    players: [player("bot", grid, { isBot: true, botLevel: "hard" })],
    phase: { kind: "choose" },
    discard: [card("d", 6)],
    deck: [card("p", 3)],
    current: 0,
  });
  assert.deepEqual(suggest(state)?.action, { type: "draw" });
});

test("un bot difficile prend un 6 qui termine une colonne", () => {
  const grid = zeros(12, false);
  grid[0] = up("a", 6);
  grid[4] = up("b", 6);
  grid[8] = down("c", 3);
  const state = room({
    players: [player("bot", grid, { isBot: true, botLevel: "hard" })],
    phase: { kind: "choose" },
    discard: [card("d", 6)],
    deck: [card("p", 3)],
    current: 0,
  });
  assert.deepEqual(suggest(state)?.action, { type: "take-discard" });
});

test("un bot extrême prend un 6 qui finit sa colonne malgré une carte faible", () => {
  const grid = zeros(12);
  grid[0] = down("a", 6);
  grid[4] = down("b", 6);
  grid[8] = up("odd", 9);
  grid[1] = down("low", 0);
  const state = room({
    players: [player("bot", grid, { isBot: true, botLevel: "extreme" })],
    phase: { kind: "choose" },
    discard: [card("d", 6)],
    deck: [card("p", 3)],
    current: 0,
  });
  assert.deepEqual(suggest(state)?.action, { type: "take-discard" });
});

test("un bot difficile laisse un 4 ou un 9 tant qu'il peut retourner", () => {
  const grid = zeros(12, false);
  grid[0] = up("high", 12);
  const low = room({
    players: [player("bot", grid, { isBot: true, botLevel: "hard" })],
    phase: { kind: "choose" },
    discard: [card("d", 4)],
    deck: [card("p", 3)],
    current: 0,
  });
  const high = room({
    players: [player("bot", grid, { isBot: true, botLevel: "hard" })],
    phase: { kind: "choose" },
    discard: [card("d", 9)],
    deck: [card("p", 3)],
    current: 0,
  });
  assert.deepEqual(suggest(low)?.action, { type: "draw" });
  assert.deepEqual(suggest(high)?.action, { type: "draw" });
});

test("un bot difficile prend un 4 qui termine une colonne", () => {
  const grid = zeros(12, false);
  grid[0] = up("a", 4);
  grid[4] = up("b", 4);
  grid[8] = down("c", 8);
  const state = room({
    players: [player("bot", grid, { isBot: true, botLevel: "hard" })],
    phase: { kind: "choose" },
    discard: [card("d", 4)],
    deck: [card("p", 3)],
    current: 0,
  });
  assert.deepEqual(suggest(state)?.action, { type: "take-discard" });
});

test("un bot extrême garde un 2 pour couvrir une grosse carte", () => {
  const grid = zeros(12, false);
  grid[0] = up("high", 12);
  grid[1] = down("hidden", 8);
  const state = room({
    players: [player("bot", grid, { isBot: true, botLevel: "extreme" })],
    phase: { kind: "choose" },
    discard: [card("d", 2)],
    deck: [card("p", 6)],
    current: 0,
  });
  assert.deepEqual(suggest(state)?.action, { type: "take-discard" });
});

test("un bot normal laisse un 6 tant qu'il reste des cartes cachées", () => {
  const grid = zeros(12, false);
  grid[0] = up("high", 10);
  const state = room({
    players: [player("bot", grid, { isBot: true, botLevel: "normal" })],
    phase: { kind: "choose" },
    discard: [card("d", 6)],
    deck: [card("p", 3)],
    current: 0,
  });
  assert.deepEqual(suggest(state)?.action, { type: "draw" });
});

test("un bot extrême pioche pour retourner mieux que la défausse", () => {
  const grid = zeros(12).map((slot, index) => up(`u${index}`, 2));
  grid[0] = up("high", 11);
  grid[1] = down("good", 0);
  grid[2] = down("other", 3);
  const state = room({
    players: [player("bot", grid, { isBot: true, botLevel: "extreme" })],
    phase: { kind: "choose" },
    discard: [card("d", 6)],
    deck: [card("p", 7)],
    current: 0,
  });
  assert.deepEqual(suggest(state)?.action, { type: "draw" });
});

test("un bot extrême défausse un tirage pire qu'une carte cachée", () => {
  const grid = zeros(12).map((slot, index) => up(`u${index}`, 2));
  grid[0] = up("high", 11);
  grid[1] = down("good", 0);
  grid[2] = down("other", 3);
  const state = room({
    players: [player("bot", grid, { isBot: true, botLevel: "extreme" })],
    phase: { kind: "hold", card: card("h", 7), fromDeck: true },
    current: 0,
  });
  assert.deepEqual(suggest(state)?.action, { type: "discard-drawn" });
});

test("un bot extrême ferme à zéro même si l'autre est négatif", () => {
  const grid = zeros(12);
  grid[0] = down("last", 0);
  const foe = zeros(12);
  foe[0] = up("neg", -2);
  const state = room({
    players: [
      player("bot", grid, { isBot: true, botLevel: "extreme" }),
      player("foe", foe),
    ],
    phase: { kind: "hold", card: card("h", 8), fromDeck: true },
    current: 0,
  });
  assert.deepEqual(suggest(state)?.action, { type: "discard-drawn" });
});

test("un bot extrême ferme sous 5 si les autres ne sont pas loin", () => {
  const grid = zeros(12);
  grid[0] = down("last", 2);
  grid[1] = up("high", 10);
  grid[2] = up("low", -8);
  const foe = zeros(12);
  foe[0] = up("near", 2);
  const state = room({
    players: [
      player("bot", grid, { isBot: true, botLevel: "extreme" }),
      player("foe", foe),
    ],
    phase: { kind: "hold", card: card("h", 6), fromDeck: true },
    current: 0,
  });
  assert.deepEqual(suggest(state)?.action, { type: "discard-drawn" });
});

test("un bot extrême couvre une grosse carte isolée plutôt qu'un 1 caché", () => {
  const grid = zeros(12);
  grid[0] = up("high", 11);
  grid[1] = down("one", 1);
  grid[2] = down("low", -1);
  const state = room({
    players: [player("bot", grid, { isBot: true, botLevel: "extreme" })],
    phase: { kind: "hold", card: card("h", 0), fromDeck: true },
    current: 0,
  });
  assert.deepEqual(suggest(state)?.action, { type: "swap", index: 0 });
});

test("un bot extrême ne ferme pas sous 5 si l'autre est négatif", () => {
  const grid = zeros(12);
  grid[0] = down("last", 2);
  grid[1] = up("high", 10);
  grid[2] = up("low", -8);
  const foe = zeros(12);
  foe[0] = up("neg", -1);
  const state = room({
    players: [
      player("bot", grid, { isBot: true, botLevel: "extreme" }),
      player("foe", foe),
    ],
    phase: { kind: "hold", card: card("h", 1), fromDeck: true },
    current: 0,
  });
  assert.deepEqual(suggest(state)?.action, { type: "swap", index: 1 });
});

test("un bot extrême retourne la carte qui termine sa colonne", () => {
  const grid = zeros(12);
  grid[0] = up("seen", 9);
  grid[4] = down("hid", 9);
  grid[8] = down("hid2", 9);
  grid[1] = down("low", 0);
  const state = room({
    players: [player("bot", grid, { isBot: true, botLevel: "extreme" })],
    phase: { kind: "flip" },
    current: 0,
  });
  assert.deepEqual(suggest(state, () => 0)?.action, { type: "flip", index: 4 });
});

test("un bot extrême montre d'abord sa plus grosse carte", () => {
  const grid = zeros(12, false);
  grid[2] = down("high", 12);
  const state = room({
    players: [player("bot", grid, { isBot: true, botLevel: "extreme" })],
    phase: { kind: "opening" },
    current: 0,
  });
  assert.deepEqual(suggest(state)?.action, { type: "flip", index: 2 });
});

test("un bot normal retourne ses deux cartes dans des colonnes différentes", () => {
  const grid = zeros(12, false);
  grid[0] = up("open", 3);
  const state = room({
    players: [player("bot", grid, { isBot: true, botLevel: "normal" })],
    phase: { kind: "opening" },
    current: 0,
  });
  const action = suggest(state)?.action;
  assert.equal(action?.type, "flip");
  if (action?.type === "flip") assert.notEqual(action.index % 4, 0);
});

test("ajouter un bot retient le niveau choisi", () => {
  const state = createRoom({ code: "ABCD", hostId: host, hostName: "Sam" });
  const hard = applyAction(state, host, { type: "add-bot", level: "hard" });
  assert.equal(hard.state.players[1]?.botLevel, "hard");
  const plain = applyAction(state, host, { type: "add-bot" });
  assert.equal(plain.state.players[1]?.botLevel, "normal");
  assert.equal(project(hard.state, host).players[1]?.botLevel, "hard");
});

test("retirer le joueur dont c'est le tour passe au suivant", () => {
  const state = room({
    players: [
      player("a", [up("a1", 4), down("a2", 9)]),
      player("b", [up("b1", 3), down("b2", 8)]),
      player("c", zeros(2)),
    ],
    phase: { kind: "choose" },
    deck: [card("deck", 1)],
    discard: [card("top", 2)],
    current: 0,
  });
  assert.equal(
    dismissPlayer(state, "a", () => 0),
    true
  );
  assert.deepEqual(
    state.players.map((seat) => seat.id),
    ["b", "c"]
  );
  assert.equal(state.current, 0);
  assert.equal(state.phase.kind, "choose");
  assert.equal(
    state.deck.some((entry) => entry.id === "a2"),
    true
  );
  assert.equal(state.discard.at(-1)?.id, "top");
  assert.equal(
    state.discard.some((entry) => entry.id === "a1"),
    true
  );
});

test("retirer un joueur qui tient une carte piochée la remet dans la pioche", () => {
  const state = room({
    players: [player("a", zeros(2)), player("b", zeros(2))],
    phase: { kind: "hold", card: card("held", 6), fromDeck: true },
    deck: [card("deck", 1)],
    current: 0,
  });
  assert.equal(
    dismissPlayer(state, "a", () => 0),
    true
  );
  assert.equal(state.players.length, 1);
  assert.equal(state.phase.kind, "over");
  assert.equal(
    state.deck.some((entry) => entry.id === "held"),
    true
  );
});

test("retirer un joueur pendant le dernier tour donne la main au suivant", () => {
  const state = room({
    players: [
      player("a", zeros(2)),
      player("b", zeros(2)),
      player("c", zeros(2)),
    ],
    phase: { kind: "flip" },
    lastRound: true,
    pending: ["b", "c"],
    closerId: "a",
    current: 1,
  });
  assert.equal(
    dismissPlayer(state, "b", () => 0),
    true
  );
  assert.deepEqual(state.pending, ["c"]);
  assert.equal(state.players[state.current]?.id, "c");
  assert.equal(state.phase.kind, "choose");
  assert.equal(state.lastRound, true);
});

test("retirer le dernier joueur sans cartes retournées débloque l'ouverture", () => {
  const state = room({
    players: [
      player("a", [up("a1", 1), up("a2", 2)]),
      player("b", [up("b1", 4), up("b2", 5)]),
      player("c", [down("c1", 9), down("c2", 8)]),
    ],
    phase: { kind: "opening" },
    current: 0,
  });
  assert.equal(
    dismissPlayer(state, "c", () => 0),
    true
  );
  assert.equal(state.phase.kind, "choose");
  assert.equal(
    state.players.some((seat) => seat.id === "c"),
    false
  );
});

test("ce n'est pas le tour de l'autre joueur", () => {
  const state = room({
    players: [player(host, zeros(12)), player("b", zeros(12))],
    phase: { kind: "choose" },
    discard: [card("d", 1)],
    deck: [card("p", 2)],
    current: 0,
  });
  assert.equal(applyAction(state, "b", { type: "draw" }).ok, false);
});

function scoreGrid(total: number): Slot[] {
  const grid = zeros(12);
  grid[0] = up("score", total);
  grid[11] = down("flip", 0);
  return grid;
}

function sumVisible(entry: Player) {
  return entry.grid.reduce(
    (sum, slot) => sum + (slot?.faceUp ? slot.value : 0),
    0
  );
}

if (failures.length > 0) {
  process.exit(1);
}
