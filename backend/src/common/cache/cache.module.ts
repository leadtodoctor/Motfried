import { Global, Module } from '@nestjs/common';
import { CompanyCache } from './company-cache.service';

@Global()
@Module({ providers: [CompanyCache], exports: [CompanyCache] })
export class CacheModule {}
