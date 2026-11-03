import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { DataSource } from 'typeorm';

/**
 * GET /api/health: whether this instance can serve requests, for the platform's health check (Railway, Docker).
 * Public and unthrottled; it says only "up" or "down", never versions or settings. Down means the database did not
 * answer, so a new deploy whose database is unreachable is never switched in front of the old one.
 */
@Controller('health')
@SkipThrottle()
export class HealthController {
  constructor(private readonly dataSource: DataSource) {}

  @Get()
  async check() {
    try {
      await this.dataSource.query('SELECT 1');
    } catch {
      throw new ServiceUnavailableException({ status: 'down', database: 'down' });
    }
    return { status: 'ok', database: 'up' };
  }
}
