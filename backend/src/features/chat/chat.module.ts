import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { resolveJwtSecret } from '../../common/config/jwt-secret';
import { ChatController, MobileChatController } from './chat.controller';
import { ChatGateway } from './chat.gateway';
import { ChatService } from './chat.service';

@Module({
  imports: [
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({ secret: resolveJwtSecret(config.get<string>('JWT_SECRET')) }),
    }),
  ],
  controllers: [ChatController, MobileChatController],
  providers: [ChatService, ChatGateway],
})
export class ChatModule {}
