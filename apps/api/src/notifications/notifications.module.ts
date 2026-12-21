import { Module } from '@nestjs/common';
import { ApnsService } from './apns.service';
import { DevicesController } from './devices.controller';
import { LiveController } from './live.controller';
import { LiveHubService } from './live-hub.service';
import { NotificationDispatcherService } from './notification-dispatcher.service';
import { PushService } from './push.service';
import { PushStatusController } from './push-status.controller';

@Module({
  controllers: [LiveController, DevicesController, PushStatusController],
  providers: [LiveHubService, PushService, ApnsService, NotificationDispatcherService],
})
export class NotificationsModule {}
