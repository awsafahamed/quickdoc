import { Module } from '@nestjs/common';
import { StorageModule } from '../storage/storage.module';
import { OrderMaintenanceService } from './order-maintenance.service';
import { OrderChatController } from './order-chat.controller';

@Module({
  imports: [StorageModule],
  controllers: [OrderChatController],
  providers: [OrderMaintenanceService],
  exports: [OrderMaintenanceService],
})
export class OrdersModule {}
