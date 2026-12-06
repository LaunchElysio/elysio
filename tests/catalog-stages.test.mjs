import assert from "node:assert/strict";
import test from "node:test";
import { almostBondBps, catalogLane, curveBond } from "../lib/catalog-types.ts";

test("a curve may enter and leave Almost Bond before it completes", () => {
  for (const [bps, lane] of [
    [0, "new"],
    [almostBondBps - 1, "new"],
    [almostBondBps, "almost"],
    [9999, "almost"],
    [almostBondBps - 1, "new"],
  ]) {
    assert.equal(catalogLane(curveBond(bps)), lane);
  }
});

test("completion of the progress meter does not establish graduation", () => {
  assert.deepEqual(curveBond(10000), { kind: "pending", progressBps: 10000 });
  assert.equal(catalogLane(curveBond(10000)), "almost");
  assert.equal(catalogLane({ kind: "graduated", at: null }), "bonding");
});

test("direct pools and missing evidence stay out of the two curve lanes", () => {
  assert.equal(catalogLane({ kind: "direct", at: 10 }), "new");
  for (const bps of [null, NaN, -1, 10001, 1.5, Infinity]) {
    assert.equal(curveBond(bps), undefined);
    assert.equal(catalogLane(curveBond(bps)), "new");
  }
});
