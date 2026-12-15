import { Module } from '@nestjs/common';
import { DistributionController } from './distribution.controller';
import { LinksService } from './links.service';
import { DistributionService } from './distribution.service';
import { PoolReturnJob } from './pool-return.job';
import { PoolReturnService } from './pool-return.service';

@Module({ controllers: [DistributionController], providers: [DistributionService, LinksService, PoolReturnService, PoolReturnJob], exports: [DistributionService, PoolReturnService, LinksService] })
export class DistributionModule {}
