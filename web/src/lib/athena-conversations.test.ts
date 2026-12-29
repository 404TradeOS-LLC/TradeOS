import assert from "node:assert/strict";
import { test } from "node:test";
import {
  attachmentLabel,
  conversationTitle,
  parseConversationList,
  parseConversationTurns,
} from "./athena-conversations.ts";

test("parseConversationList drops malformed rows and sorts newest first", () => {
  const list = parseConversationList({
    conversations: [
      { id: "a", title: "Deck", status: "active", turnCount: 2, lastActivityAt: "2026-12-24T00:00:00Z" },
      { id: "", status: "active" },
      { id: "b", title: null, status: "archived", turnCount: 4, lastActivityAt: "2026-12-25T00:00:00Z" },
      { id: "c", status: "deleted" },
      "nope",
    ],
  });
  assert.deepEqual(list.map((entry) => entry.id), ["b", "a"]);
  assert.equal(conversationTitle(list[0]), "Untitled conversation");
  assert.equal(conversationTitle(list[1]), "Deck");
});

test("parseConversationTurns keeps role/channel and never surfaces attachment paths", () => {
  const turns = parseConversationTurns({
    turns: [
      {
        id: "t1", role: "user", channel: "photo", text: "what siding?",
        attachment: { kind: "project_photo", path: "proj/secret.jpg", bucket: "project-files" },
      },
      { id: "t2", role: "athena", channel: "text", text: "lap siding", attachment: null },
      { id: "t3", role: "system", text: "ignore" },
    ],
  });
  assert.equal(turns.length, 2);
  assert.equal(attachmentLabel(turns[0]), "Project photo attached");
  assert.equal(JSON.stringify(turns).includes("secret.jpg"), false);
  assert.equal(attachmentLabel(turns[1]), null);
});
