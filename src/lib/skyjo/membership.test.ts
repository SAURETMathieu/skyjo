import assert from "node:assert/strict";

import { membershipPresence } from "./membership.ts";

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

test("aucune ligne garde la présence déjà stockée dans la partie", () => {
  assert.equal(membershipPresence(null), null);
  assert.equal(membershipPresence([]), null);
});

test("la présence indexée remplace le json", () => {
  const presence = membershipPresence([
    {
      player_id: "you",
      seen_at: "2026-12-03T12:00:00.000Z",
      left_at: null,
    },
    {
      player_id: "bot-1",
      seen_at: null,
      left_at: null,
    },
    {
      player_id: "gone",
      seen_at: "2026-12-03T11:00:00.000Z",
      left_at: "2026-12-03T11:30:00.000Z",
    },
  ]);
  assert.deepEqual(presence?.seen, {
    you: Date.parse("2026-12-03T12:00:00.000Z"),
    gone: Date.parse("2026-12-03T11:00:00.000Z"),
  });
  assert.deepEqual(presence?.left, ["gone"]);
  assert.equal(
    presence?.leftAt.gone,
    Date.parse("2026-12-03T11:30:00.000Z")
  );
});

if (failures.length > 0) {
  console.error(`${failures.length} test(s) en échec`);
  process.exit(1);
}
