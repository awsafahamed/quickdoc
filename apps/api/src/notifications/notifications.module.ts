import { Module } from '@nestjs/common';
import { DevicesController } from './devices.controller';
import { LiveController } from './live.controller';
import { LiveHubService } from './live-hub.service';
import { NotificationDispatcherService } from './notification-dispatcher.service';
import { PushService } from './push.service';

@Module({
  controllers: [LiveController, DevicesController],
  providers: [LiveHubService, PushService, NotificationDispatcherService],
})
export class NotificationsModule {}
