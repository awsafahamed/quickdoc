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

type Side = 'CUSTOMER' | 'SHOP' | 'RIDER';
type Channel = 'SHOP' | 'RIDER';
type AuthRequest = { user: { id: string } };

/** A rider can message the customer while the delivery is running and a short while after. */
const RIDER_CHAT_STATUSES = ['RIDER_ASSIGNED', 'PICKED_UP', 'OUT_FOR_DELIVERY'];
const AFTER_DELIVERY_MS = 2 * 60 * 60 * 1000;

export function riderChatOpen(order: { status: string; updatedAt: Date }, now = Date.now()) {
  if (RIDER_CHAT_STATUSES.includes(order.status)) return true;
  return order.status === 'DELIVERED' && now - order.updatedAt.getTime() < AFTER_DELIVERY_MS;
}

/**
 * Chats about one order. The SHOP channel is between the customer and the shop; the RIDER
 * channel is between the customer and the delivery rider. Each side only sees its own channel,
 * and phone numbers never need to be shared. Both sides poll for new messages.
 */
@Controller()
@UseGuards(AuthGuard('jwt'))
export class OrderChatController {
  constructor(private readonly prisma: PrismaService) {}

  private async orderFor(side: Side, channel: Channel, orderId: string, userId: string) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: {
        id: true, reference: true, customerId: true, status: true, updatedAt: true,
        Shop: { select: { id: true, name: true, ownerId: true, staff: { select: { userId: true } } } },
        DeliveryAssignment: { select: { riderId: true, RiderProfile: { select: { User: { select: { name: true } } } } } },
      },
    });
    if (!order) throw new NotFoundException('Order was not found');
    const riderId = order.DeliveryAssignment?.riderId ?? null;
    if (side === 'CUSTOMER') {
      if (order.customerId !== userId) throw new NotFoundException('Order was not found');
      if (channel === 'RIDER' && !riderId) throw new ForbiddenException('A rider has not been assigned to this order yet');
    } else if (side === 'SHOP') {
      if (!(order.Shop.ownerId === userId || order.Shop.staff.some((member) => member.userId === userId))) throw new ForbiddenException('This order belongs to another shop');
    } else if (riderId !== userId) {
      throw new NotFoundException('Order was not found');
    }
    return { ...order, riderId, riderName: order.DeliveryAssignment?.RiderProfile.User.name ?? 'Your rider' };
  }

  private async list(side: Side, channel: Channel, orderId: string, userId: string) {
    const order = await this.orderFor(side, channel, orderId, userId);
    // Opening the chat marks the other side's messages in this channel as read.
    await this.prisma.orderMessage.updateMany({ where: { orderId, channel, senderRole: { not: side }, readAt: null }, data: { readAt: new Date() } });
    const messages = await this.prisma.orderMessage.findMany({ where: { orderId, channel }, orderBy: { createdAt: 'asc' }, take: 500 });
    const open = channel === 'SHOP' || riderChatOpen(order);
    return { data: messages.map((message) => ({ ...message, mine: message.senderRole === side })), meta: { open, riderName: channel === 'RIDER' ? order.riderName : undefined } };
  }

  private async send(side: Side, channel: Channel, orderId: string, userId: string, body: string) {
    const order = await this.orderFor(side, channel, orderId, userId);
    if (channel === 'RIDER' && !riderChatOpen(order)) throw new ForbiddenException('This delivery has finished, so the chat is closed');
    const message = await this.prisma.$transaction(async (tx) => {
      // Notify only once per unread burst so a conversation does not flood notifications.
      const alreadyWaiting = await tx.orderMessage.count({ where: { orderId, channel, senderRole: side, readAt: null } });
      const created = await tx.orderMessage.create({ data: { id: randomUUID(), orderId, senderId: userId, senderRole: side, channel, body } });
      if (!alreadyWaiting) {
        const preview = `Order ${order.reference}: ${body.slice(0, 140)}`;
        if (side === 'CUSTOMER' && channel === 'SHOP') await notifyUsers(tx, [order.Shop.ownerId, ...order.Shop.staff.map((member) => member.userId)], 'New message from a customer', preview);
        else if (side === 'CUSTOMER' && order.riderId) await notifyUsers(tx, [order.riderId], 'Message from your customer', preview);
        else if (side === 'SHOP') await notifyUsers(tx, [order.customerId], `Message from ${order.Shop.name}`, preview);
        else if (side === 'RIDER') await notifyUsers(tx, [order.customerId], `Message from ${order.riderName}`, preview);
      }
      return created;
    });
    return { data: { ...message, mine: true } };
  }

  @Get('customer/orders/:id/messages')
  customerMessages(@Param('id', new ParseUUIDPipe()) id: string, @Req() request: AuthRequest) {
    return this.list('CUSTOMER', 'SHOP', id, request.user.id);
  }

  @Post('customer/orders/:id/messages')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  customerSend(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: MessageDto, @Req() request: AuthRequest) {
    return this.send('CUSTOMER', 'SHOP', id, request.user.id, dto.body);
  }

  @Get('customer/orders/:id/rider-messages')
  customerRiderMessages(@Param('id', new ParseUUIDPipe()) id: string, @Req() request: AuthRequest) {
    return this.list('CUSTOMER', 'RIDER', id, request.user.id);
  }

  @Post('customer/orders/:id/rider-messages')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  customerRiderSend(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: MessageDto, @Req() request: AuthRequest) {
    return this.send('CUSTOMER', 'RIDER', id, request.user.id, dto.body);
  }

  @Get('shop/me/orders/:id/messages')
  shopMessages(@Param('id', new ParseUUIDPipe()) id: string, @Req() request: AuthRequest) {
    return this.list('SHOP', 'SHOP', id, request.user.id);
  }

  @Post('shop/me/orders/:id/messages')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  shopSend(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: MessageDto, @Req() request: AuthRequest) {
    return this.send('SHOP', 'SHOP', id, request.user.id, dto.body);
  }

  @Get('riders/orders/:id/messages')
  riderMessages(@Param('id', new ParseUUIDPipe()) id: string, @Req() request: AuthRequest) {
    return this.list('RIDER', 'RIDER', id, request.user.id);
  }

  @Post('riders/orders/:id/messages')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  riderSend(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: MessageDto, @Req() request: AuthRequest) {
    return this.send('RIDER', 'RIDER', id, request.user.id, dto.body);
  }
}
