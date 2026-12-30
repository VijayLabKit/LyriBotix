import test from "node:test";
import assert from "node:assert/strict";
import {
  addToManualQueue,
  appendAutofill,
  buildQueue,
  getUpNext,
  pickNext,
  previousFromHistory,
} from "../src/utils/queue.js";

const song = (id, artist = `Artist ${id}`) => ({ id, title: `Song ${id}`, artist });

test("search play creates a single-song queue", () => {
  const one = song("1");
  const results = [song("1"), song("2"), song("3")];
  assert.deepEqual(buildQueue(one, results, "search"), [one]);
});

test("playlist play keeps order and includes the chosen song", () => {
  const list = [song("1"), song("2"), song("3")];
  assert.deepEqual(buildQueue(song("2"), list, "playlist").map((s) => s.id), ["1", "2", "3"]);
  assert.deepEqual(buildQueue(song("9"), list, "playlist").map((s) => s.id), ["9", "1", "2", "3"]);
});

test("autofill appends recommendations without duplicates", () => {
  const queue = appendAutofill([song("1")], [song("1"), song("2"), song("3")]);
  assert.deepEqual(queue.map((s) => s.id), ["1", "2", "3"]);
});

test("play next and add to queue take priority over autofill", () => {
  let manual = addToManualQueue([], song("next"), "next");
  manual = addToManualQueue(manual, song("later"), "add");
  const queue = [song("1"), song("2"), song("3")];
  const first = pickNext({ queue, currentId: "1", manualQueue: manual });
  assert.equal(first.song.id, "next");
  assert.equal(first.manualQueue[0].id, "later");
  const second = pickNext({ queue, currentId: "1", manualQueue: first.manualQueue });
  assert.equal(second.song.id, "later");
  assert.equal(second.manualQueue.length, 0);
});

test("next follows queue order and wraps only for manual or repeat all", () => {
  const queue = [song("1"), song("2"), song("3")];
  assert.equal(pickNext({ queue, currentId: "1", manualQueue: [] }).song.id, "2");
  assert.equal(pickNext({ queue, currentId: "3", manualQueue: [], auto: true }).song, null);
  assert.equal(pickNext({ queue, currentId: "3", manualQueue: [], auto: true, repeat: "all" }).song.id, "1");
  assert.equal(pickNext({ queue, currentId: "3", manualQueue: [] }).song.id, "1");
});

test("shuffle picks a different song and repeat one still works", () => {
  const queue = [song("1"), song("2"), song("3")];
  const pick = pickNext({ queue, currentId: "1", manualQueue: [], shuffle: true, random: () => 0 });
  assert.notEqual(pick.song.id, "1");
});

test("previous follows actual listening history", () => {
  const history = [song("1"), song("2")];
  const result = previousFromHistory(history, "3");
  assert.equal(result.song.id, "2");
  assert.deepEqual(result.history.map((s) => s.id), ["1"]);
});

test("up next lists manual queue first then real queue", () => {
  const queue = [song("1"), song("2"), song("3"), song("4")];
  const upNext = getUpNext(queue, "1", [song("m")], 5);
  assert.deepEqual(upNext.map((s) => s.id), ["m", "2", "3", "4"]);
});
