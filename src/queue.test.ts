import assert from "node:assert/strict"
import { test } from "node:test"
import { enqueue, MAX_QUEUE, popNext, type SoundEvent } from "./queue.js"

test("collapses a repeated event", () => {
  assert.deepEqual(enqueue(["stop"], "stop"), ["stop"])
})

test("drops the least important entry when over capacity", () => {
  let queue: SoundEvent[] = []
  for (const event of ["sessionStart", "promptSubmit", "stop", "permission"] as SoundEvent[]) {
    queue = enqueue(queue, event)
  }
  assert.equal(queue.length, MAX_QUEUE)
  assert.ok(!queue.includes("sessionStart"))
})

test("drops the incoming event when it is the least important", () => {
  assert.deepEqual(enqueue(["permission", "notification", "stop"], "sessionStart"), [
    "permission",
    "notification",
    "stop",
  ])
})

test("pops the most important entry first", () => {
  const { next, rest } = popNext(["promptSubmit", "permission", "stop"])
  assert.equal(next, "permission")
  assert.deepEqual(rest, ["promptSubmit", "stop"])
  assert.deepEqual(popNext([]), { next: null, rest: [] })
})
