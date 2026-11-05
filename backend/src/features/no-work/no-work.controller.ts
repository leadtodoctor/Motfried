import { Controller, Get, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Tenant } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { TenantApi } from '../../common/decorators/tenant-api.decorator';
import { TenantPrincipal, tenantScope } from '../../common/tenant/tenant-scope';
import { NoWorkBell } from './no-work-bell';
import { NoWorkService } from './no-work.service';

@Controller('no-work')
@TenantApi()
@RequirePermission('leads.manage')
export class NoWorkController {
  constructor(private readonly service: NoWorkService, private readonly bell: NoWorkBell) {}

  /** Server-sent events: one `data: press` line each time a rep of this company presses "مفيش شغل". */
  @Get('stream')
  stream(@Tenant() user: TenantPrincipal, @Req() req: Request, @Res() res: Response) {
    res.set({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();
    res.write(': open\n\n');
    const stop = this.bell.listen(tenantScope(user) as string, () => res.write('data: press\n\n'));
    const heartbeat = setInterval(() => res.write(': hb\n\n'), 25_000);
    req.on('close', () => { clearInterval(heartbeat); stop(); });
  }

  @Get('recent')
  recent(@Query('since') since: string, @Tenant() user: TenantPrincipal) { return this.service.recent(user, since); }
}
