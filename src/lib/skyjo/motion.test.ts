import assert from "node:assert/strict";

import { applyOptimism, remoteVisual, type OptimisticView } from "./motion.ts";
import type { GameView } from "./types.ts";

function test(name: string, run: () => void) {
  try {
    run();
    console.log(`ok ${name}`);
  } catch (error) {
    console.error(`fail ${name}`);
    throw error;
  }
}

function view(patch: Partial<GameView> = {}): OptimisticView {
  return {
    code: "TEST",
    revision: 1,
    youId: "me",
    hostId: "me",
    youAreHost: true,
    round: 1,
    phase: "choose",
    yourTurn: true,
    lastRound: false,
    deckCount: 20,
    discardTop: 4,
    hand: null,
    opponentHolding: false,
    opponentHand: null,
    holdFromDeck: false,
    currentPlayerId: "me",
    closerId: null,
    lastEvent: "",
    hint: "",
    players: [
      {
        id: "me",
        name: "Moi",
        isBot: false,
        isYou: true,
        connected: true,
        left: false,
        total: 0,
        current: true,
        grid: [{ empty: false, faceUp: false, value: null }],
        visible: 0,
        hidden: 12,
      },
    ],
    summary: null,
    uncovered: [],
    exchange: null,
    placed: null,
    winners: [],
    flipsNeeded: 0,
    actions: {
      flip: false,
      draw: true,
      takeDiscard: true,
      swap: false,
      discardDrawn: false,
      nextRound: false,
      rematch: false,
      start: false,
      addBot: false,
    },
    optimism: null,
    ...patch,
  };
}

test("une pioche optimiste ne retire pas la carte une deuxième fois", () => {
  const drawn = applyOptimism(view(), { kind: "draw", deckCount: 20 });
  assert.equal(drawn.deckCount, 19);
  assert.equal(drawn.optimism?.kind, "draw");
  const confirmed = applyOptimism(
    view({ deckCount: 19, hand: 7, holdFromDeck: true }),
    { kind: "draw", deckCount: 20 }
  );
  assert.equal(confirmed.deckCount, 19);
  assert.equal(confirmed.hand, 7);
  assert.equal(confirmed.optimism, null);
});

test("prendre la défausse montre la carte sans inventer celle d'en dessous", () => {
  const taken = applyOptimism(view(), { kind: "take", value: 4 });
  assert.equal(taken.hand, 4);
  assert.equal(taken.discardTop, 4);
  assert.equal(taken.actions.swap, false);
  const confirmed = applyOptimism(view({ hand: 4, discardTop: 1 }), {
    kind: "take",
    value: 4,
  });
  assert.equal(confirmed.optimism, null);
  assert.equal(confirmed.discardTop, 1);
});

test("un retournement adverse se voit avant le coup suivant", () => {
  const hidden = { empty: false, faceUp: false, value: null };
  const shown = { empty: false, faceUp: true, value: 8 };
  const before = view({
    yourTurn: false,
    currentPlayerId: "bot",
    players: [
      view().players[0],
      {
        ...view().players[0],
        id: "bot",
        name: "Léo",
        isBot: true,
        isYou: false,
        current: true,
        grid: [hidden],
      },
    ],
  });
  const after = view({
    revision: 2,
    yourTurn: false,
    currentPlayerId: "bot",
    players: [before.players[0], { ...before.players[1], grid: [shown] }],
  });
  assert.equal(remoteVisual(before, after), true);
  assert.equal(remoteVisual(after, after), false);
});
