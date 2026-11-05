import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PoolReturnService } from './pool-return.service';

/** Checks every minute whether a company's end-of-day sweep is due. Off in tests (POOL_RETURN_OFF, or NODE_ENV=test). */
@Injectable()
export class PoolReturnJob implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running = false;
  constructor(private readonly service: PoolReturnService) {}

  onModuleInit() {
    if (process.env.POOL_RETURN_OFF || process.env.NODE_ENV === 'test') return;
    const tick = async () => {
      if (this.running) return;
      this.running = true;
      try { await this.service.sweepAll(); } finally { this.running = false; }
    };
    setTimeout(tick, 15_000).unref();
    this.timer = setInterval(tick, 60_000);
    this.timer.unref();
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }
}
