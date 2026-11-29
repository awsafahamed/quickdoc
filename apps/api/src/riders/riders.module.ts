import { Module } from '@nestjs/common';
import { RidersController } from './riders.controller';
import { RiderCourierController } from './rider-courier.controller';

@Module({
  controllers: [RidersController, RiderCourierController],
})
export class RidersModule {}
