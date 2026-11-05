import { Injectable } from '@nestjs/common';
import { EventEmitter } from 'node:events';

/**
 * The doorbell behind the dashboard's "مفيش شغل" notice. A press rings it with the company id only (no data):
 * every open dashboard stream of that company answers by asking /no-work/recent, where the team lock and the
 * "since" watermark already are.
 */
@Injectable()
export class NoWorkBell {
  private readonly emitter = new EventEmitter();
  constructor() { this.emitter.setMaxListeners(500); }

  ring(companyId: string) { this.emitter.emit('press', companyId); }

  /** Subscribes to the presses of one company; returns the unsubscribe function. */
  listen(companyId: string, onPress: () => void): () => void {
    const handler = (id: string) => { if (id === companyId) onPress(); };
    this.emitter.on('press', handler);
    return () => this.emitter.off('press', handler);
  }
}
