import { Injectable } from '@nestjs/common';

export type LiveListener = (event: string, data: unknown) => void;

/**
 * Registry of the live streams that are open right now, per user. The delivery loop publishes a
 * short signal ("something changed") and the apps refresh straight away instead of waiting for
 * their next poll. Streams live in this process; with several API instances a client simply sees
 * signals from the instance it is connected to, and the apps' slower polling covers the rest.
 */
@Injectable()
export class LiveHubService {
  static readonly MAX_STREAMS_PER_USER = 5;
  private readonly streams = new Map<string, Set<LiveListener>>();

  subscribe(userId: string, listener: LiveListener): () => void {
    let set = this.streams.get(userId);
    if (!set) {
      set = new Set();
      this.streams.set(userId, set);
    }
    // Someone with many tabs open: end the oldest stream rather than keep them all.
    while (set.size >= LiveHubService.MAX_STREAMS_PER_USER) {
      const oldest = set.values().next().value as LiveListener;
      set.delete(oldest);
      oldest('close', null);
    }
    set.add(listener);
    return () => {
      const current = this.streams.get(userId);
      if (!current) return;
      current.delete(listener);
      if (!current.size) this.streams.delete(userId);
    };
  }

  publish(userIds: Iterable<string>, event: string, data: unknown): number {
    let delivered = 0;
    for (const userId of userIds) {
      for (const listener of this.streams.get(userId) ?? []) {
        try { listener(event, data); delivered += 1; } catch { /* a broken stream is cleaned up when it closes */ }
      }
    }
    return delivered;
  }

  openStreams(): number {
    let total = 0;
    for (const set of this.streams.values()) total += set.size;
    return total;
  }
}
