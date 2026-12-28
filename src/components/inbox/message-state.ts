import type { MessageDetail, MessageSummary } from "@/lib/services/inboxes";

const MAX_CACHED_MESSAGES = 50;

/** Stored messages never change, so a cached copy stays valid until it is deleted. */
export function cacheMessage(cache: Map<string, MessageDetail>, message: MessageDetail): void {
  cache.delete(message.id);
  cache.set(message.id, message);
  if (cache.size > MAX_CACHED_MESSAGES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) {
      cache.delete(oldest);
    }
  }
}

/** Puts a message back after a failed delete, in the server's newest-first order. */
export function restoreMessage(
  messages: MessageSummary[],
  message: MessageSummary,
): MessageSummary[] {
  if (messages.some((item) => item.id === message.id)) {
    return messages;
  }
  const isOlder = (item: MessageSummary) =>
    item.receivedAt === message.receivedAt
      ? item.id < message.id
      : item.receivedAt < message.receivedAt;
  const index = messages.findIndex(isOlder);
  return index === -1 ? [...messages, message] : messages.toSpliced(index, 0, message);
}
