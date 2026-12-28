import { cacheMessage, restoreMessage } from "@/components/inbox/message-state";
import type { MessageDetail, MessageSummary } from "@/lib/services/inboxes";
import { describe, expect, it } from "vitest";

const detail = (id: string) => ({ id }) as MessageDetail;
const summary = (id: string, minute: number) =>
  ({ id, receivedAt: `2026-12-28T10:0${minute}:00.000Z` }) as MessageSummary;

describe("cacheMessage", () => {
  it("keeps the 50 most recently stored messages", () => {
    const cache = new Map<string, MessageDetail>();
    for (let i = 0; i < 50; i += 1) {
      cacheMessage(cache, detail(`m${i}`));
    }
    cacheMessage(cache, detail("m0")); // stored again, so m1 is now the oldest
    cacheMessage(cache, detail("new"));
    expect(cache.size).toBe(50);
    expect(cache.has("m0")).toBe(true);
    expect(cache.has("m1")).toBe(false);
    expect(cache.has("new")).toBe(true);
  });
});

describe("restoreMessage", () => {
  const list = [summary("c", 3), summary("b", 2), summary("a", 1)];

  it("returns a message to its original position", () => {
    for (const removed of list) {
      const rest = list.filter((item) => item !== removed);
      expect(restoreMessage(rest, removed)).toEqual(list);
    }
    expect(restoreMessage([], summary("a", 1))).toEqual([summary("a", 1)]);
  });

  it("orders equal timestamps by id, newest first, and never duplicates", () => {
    const sameTime = [summary("z", 1), summary("m", 1), summary("a", 1)];
    expect(restoreMessage([sameTime[0]!, sameTime[2]!], sameTime[1]!)).toEqual(sameTime);
    expect(restoreMessage(list, summary("b", 2))).toBe(list);
  });
});
