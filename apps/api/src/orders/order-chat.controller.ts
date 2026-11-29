import { Body, Controller, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { Throttle } from '@nestjs/throttler';
import { Transform } from 'class-transformer';
import { IsString, Length } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { notifyUsers } from './order-lifecycle';

class MessageDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, 2000)
  body!: string;
}

type Side = 'CUSTOMER' | 'SHOP';
type AuthRequest = { user: { id: string } };

/** Chat between a customer and the shop about one order. Both sides poll for new messages. */
@Controller()
@UseGuards(AuthGuard('jwt'))
export class OrderChatController {
  constructor(private readonly prisma: PrismaService) {}

  private async orderFor(side: Side, orderId: string, userId: string) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: { id: true, reference: true, customerId: true, Shop: { select: { id: true, name: true, ownerId: true, staff: { select: { userId: true } } } } },
    });
    if (!order) throw new NotFoundException('Order was not found');
    const allowed = side === 'CUSTOMER'
      ? order.customerId === userId
      : order.Shop.ownerId === userId || order.Shop.staff.some((member) => member.userId === userId);
    if (!allowed) throw side === 'CUSTOMER' ? new NotFoundException('Order was not found') : new ForbiddenException('This order belongs to another shop');
    return order;
  }

  private async list(side: Side, orderId: string, userId: string) {
    await this.orderFor(side, orderId, userId);
    // Opening the chat marks the other side's messages as read.
    await this.prisma.orderMessage.updateMany({ where: { orderId, senderRole: side === 'CUSTOMER' ? 'SHOP' : 'CUSTOMER', readAt: null }, data: { readAt: new Date() } });
    const messages = await this.prisma.orderMessage.findMany({ where: { orderId }, orderBy: { createdAt: 'asc' }, take: 500 });
    return { data: messages.map((message) => ({ ...message, mine: message.senderRole === side })) };
  }

  private async send(side: Side, orderId: string, userId: string, body: string) {
    const order = await this.orderFor(side, orderId, userId);
    const message = await this.prisma.$transaction(async (tx) => {
      // Notify only once per unread burst so a conversation does not flood notifications.
      const alreadyWaiting = await tx.orderMessage.count({ where: { orderId, senderRole: side, readAt: null } });
      const created = await tx.orderMessage.create({ data: { id: randomUUID(), orderId, senderId: userId, senderRole: side, body } });
      if (!alreadyWaiting) {
        const recipients = side === 'CUSTOMER' ? [order.Shop.ownerId, ...order.Shop.staff.map((member) => member.userId)] : [order.customerId];
        await notifyUsers(tx, recipients, side === 'CUSTOMER' ? 'New message from a customer' : `Message from ${order.Shop.name}`, `Order ${order.reference}: ${body.slice(0, 140)}`);
      }
      return created;
    });
    return { data: { ...message, mine: true } };
  }

  @Get('customer/orders/:id/messages')
  customerMessages(@Param('id', new ParseUUIDPipe()) id: string, @Req() request: AuthRequest) {
    return this.list('CUSTOMER', id, request.user.id);
  }

  @Post('customer/orders/:id/messages')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  customerSend(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: MessageDto, @Req() request: AuthRequest) {
    return this.send('CUSTOMER', id, request.user.id, dto.body);
  }

  @Get('shop/me/orders/:id/messages')
  shopMessages(@Param('id', new ParseUUIDPipe()) id: string, @Req() request: AuthRequest) {
    return this.list('SHOP', id, request.user.id);
  }

  @Post('shop/me/orders/:id/messages')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  shopSend(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: MessageDto, @Req() request: AuthRequest) {
    return this.send('SHOP', id, request.user.id, dto.body);
  }
}
