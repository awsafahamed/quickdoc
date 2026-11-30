import { Body, Controller, Post, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { IsIn, IsString, Length } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';

class RegisterDeviceDto {
  @IsString() @Length(20, 4096) token!: string;
  @IsIn(['android', 'ios']) platform!: 'android' | 'ios';
  @IsIn(['customer', 'rider', 'shop']) app!: 'customer' | 'rider' | 'shop';
}

class UnregisterDeviceDto {
  @IsString() @Length(20, 4096) token!: string;
}

const MAX_DEVICES_PER_USER = 10;

/** A phone tells the API its push token after sign-in, and removes it when the person signs out. */
@Controller('devices')
@UseGuards(AuthGuard('jwt'))
export class DevicesController {
  constructor(private readonly prisma: PrismaService) {}

  @Post()
  async register(@Req() request: { user: { id: string } }, @Body() dto: RegisterDeviceDto) {
    const userId = request.user.id;
    // A token belongs to one install, so signing in as someone else moves it to them.
    await this.prisma.deviceToken.upsert({
      where: { token: dto.token },
      create: { userId, token: dto.token, platform: dto.platform, app: dto.app },
      update: { userId, platform: dto.platform, app: dto.app },
    });
    const stale = await this.prisma.deviceToken.findMany({ where: { userId }, orderBy: { updatedAt: 'desc' }, skip: MAX_DEVICES_PER_USER, select: { id: true } });
    if (stale.length) await this.prisma.deviceToken.deleteMany({ where: { id: { in: stale.map((device) => device.id) } } });
    return { data: { registered: true } };
  }

  @Post('unregister')
  async unregister(@Req() request: { user: { id: string } }, @Body() dto: UnregisterDeviceDto) {
    await this.prisma.deviceToken.deleteMany({ where: { token: dto.token, userId: request.user.id } });
    return { data: { registered: false } };
  }
}
