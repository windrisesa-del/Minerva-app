import assert from "node:assert/strict";
import test from "node:test";
import { Agent } from "@earendil-works/pi-agent-core";
import { AgentSession } from "@earendil-works/pi-coding-agent";

function fixture() {
  const agent = new Agent();
  const session = Object.assign(Object.create(AgentSession.prototype), {
    agent, _queuedMessageIds: new WeakMap(), _steeringMessages: [], _followUpMessages: [], _eventListeners: [],
  });
  return { agent, session };
}

test("moves exactly one duplicate-text message to steering and preserves its image", async () => {
  const { agent, session } = fixture();
  const image = { type: "image", data: "aW1hZ2U=", mimeType: "image/png" };
  await session._queueFollowUp("same", [image]);
  await session._queueFollowUp("same");
  const [first, second] = session.getQueuedMessageDetails();
  assert.notEqual(first.id, second.id);
  assert.deepEqual(session.getQueuedMessageDetails(), [first, second]);
  const original = agent.getQueuedMessages("followUp")[0];
  assert.equal(session.updateQueuedMessage(first.id, "steer").changed, true);
  assert.equal(agent.getQueuedMessages("steer")[0], original);
  assert.deepEqual(agent.getQueuedMessages("steer")[0].content[1], image);
  assert.equal(agent.getQueuedMessages("followUp").length, 1);
  assert.equal(session.getQueuedMessageDetails().find((entry) => entry.kind === "followUp").id, second.id);
  assert.equal(session.updateQueuedMessage(first.id, "steer").changed, false);
});

test("stale actions cannot affect an identical message after the original has been delivered", async () => {
  const { agent, session } = fixture();
  await session._queueFollowUp("same");
  await session._queueFollowUp("same");
  const [first, second] = session.getQueuedMessageDetails();
  agent.followUpQueue.drain();
  assert.equal(session.updateQueuedMessage(first.id, "remove").changed, false);
  assert.equal(session.getQueuedMessageDetails()[0].id, second.id);
});

test("editing an image-only item returns its attachment and leaves the next item intact", async () => {
  const { agent, session } = fixture();
  const image = { type: "image", data: "aW1hZ2U=", mimeType: "image/png" };
  await session._queueFollowUp("", [image]);
  await session._queueFollowUp("next");
  const [first, second] = session.getQueuedMessageDetails();
  assert.equal(first.imageCount, 1);
  assert.deepEqual(session.updateQueuedMessage(first.id, "remove"), { changed: true, text: "", images: [image] });
  assert.equal(agent.getQueuedMessages("followUp").length, 1);
  assert.equal(session.getQueuedMessageDetails()[0].id, second.id);
});

test("queue events include stable identities as soon as submissions are accepted", async () => {
  const { session } = fixture();
  const events = [];
  session._eventListeners.push((event) => events.push(event));
  await session._queueFollowUp("queued");
  assert.equal(events[0].entries[0].text, "queued");
  const id = events[0].entries[0].id;
  session.updateQueuedMessage(id, "steer");
  assert.equal(events.at(-1).entries[0].id, id);
  assert.equal(events.at(-1).entries[0].kind, "steer");
});
