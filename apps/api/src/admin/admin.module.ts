import { Module } from '@nestjs/common';
import { PlatformRulesService } from '../common/platform-rules';
import { AdminController } from './admin.controller';
import { AdminManageController } from './admin-manage.controller';

@Module({
  controllers: [AdminController, AdminManageController],
  providers: [PlatformRulesService],
})
export class AdminModule {}
