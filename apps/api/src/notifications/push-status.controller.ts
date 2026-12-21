import { Controller, ForbiddenException, Get, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { PrismaService } from '../prisma/prisma.service';
import { ApnsService } from './apns.service';
import { PushService } from './push.service';

/** Admin → Settings: whether phone alerts are switched on, and how many phones are signed up. */
@Controller('admin/push')
@UseGuards(AuthGuard('jwt'))
export class PushStatusController {
  constructor(private readonly prisma: PrismaService, private readonly fcm: PushService, private readonly apns: ApnsService) {}

  @Get()
  async status(@Req() request: { user: { roles: string[] } }) {
    if (!request.user.roles.includes('ADMIN')) throw new ForbiddenException('Administrator access is required');
    const groups = await this.prisma.deviceToken.groupBy({ by: ['app', 'platform'], _count: { _all: true } });
    const devices: Record<string, { android: number; ios: number }> = { customer: { android: 0, ios: 0 }, rider: { android: 0, ios: 0 } };
    for (const group of groups) {
      const app = (devices[group.app] ??= { android: 0, ios: 0 });
      if (group.platform === 'ios') app.ios += group._count._all;
      else app.android += group._count._all;
    }
    return { data: { android: this.fcm.isConfigured(), ios: this.apns.isConfigured(), devices } };
  }
}
