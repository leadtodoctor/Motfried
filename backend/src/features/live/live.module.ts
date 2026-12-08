import { Global, Module } from '@nestjs/common';
import { LiveService } from './live.service';

/** Global so any service (the pool return, the sheet poller, the public form) can announce a lead change. */
@Global()
@Module({ providers: [LiveService], exports: [LiveService] })
export class LiveModule {}
