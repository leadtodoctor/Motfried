import { Module } from '@nestjs/common';
import { MessagesAdminController } from './messages-admin.controller';
import { MessagesAdminService } from './messages-admin.service';

@Module({ controllers: [MessagesAdminController], providers: [MessagesAdminService] })
export class MessagesAdminModule {}
