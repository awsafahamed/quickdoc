import { Body, ConflictException, Controller, Delete, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Req, UseGuards, BadRequestException } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsInt, IsNumber, IsOptional, IsString, Length, Max, MaxLength, Min } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

class ProductDto {
  @Transform(trim) @IsString() @Length(2, 120) name!: string;
  @Transform(trim) @IsString() @Length(2, 60) category!: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(500) description?: string;
  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(1000000) price!: number;
  @IsOptional() @Transform(trim) @IsString() @Length(1, 24) unit?: string;
  /** Leave empty to not track stock. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1000000) stock?: number | null;
  @IsOptional() @IsBoolean() active?: boolean;
}

/** Items a shop sells to customers (folders, pens, paper, books…), separate from internal inventory. */
@Controller('shop/me/products')
@UseGuards(AuthGuard('jwt'))
export class ShopProductsController {
  constructor(private readonly prisma: PrismaService) {}

  private async shopId(userId: string) {
    const shop = await this.prisma.shop.findFirst({ where: { OR: [{ ownerId: userId }, { staff: { some: { userId } } }] }, select: { id: true } });
    if (!shop) throw new BadRequestException('No print shop is linked to this account');
    return shop.id;
  }

  private serialize<T extends { price: unknown }>(product: T) {
    return { ...product, price: Number(product.price) };
  }

  @Get()
  async list(@Req() request: { user: { id: string } }) {
    const shopId = await this.shopId(request.user.id);
    const products = await this.prisma.shopProduct.findMany({
      where: { shopId },
      include: { _count: { select: { orderItems: true } } },
      orderBy: [{ active: 'desc' }, { category: 'asc' }, { name: 'asc' }],
    });
    return { data: products.map((product) => this.serialize(product)) };
  }

  /** One listing per item name keeps the customer catalogue free of look-alike duplicates. */
  private async assertUniqueName(shopId: string, name: string, exceptId?: string) {
    const clash = await this.prisma.shopProduct.findFirst({
      where: { shopId, active: true, name: { equals: name, mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) },
      select: { id: true },
    });
    if (clash) throw new ConflictException(`You already sell "${name}". Edit that item instead of adding it again.`);
  }

  @Post()
  async create(@Req() request: { user: { id: string } }, @Body() dto: ProductDto) {
    const shopId = await this.shopId(request.user.id);
    await this.assertUniqueName(shopId, dto.name);
    const product = await this.prisma.shopProduct.create({
      data: { id: randomUUID(), shopId, name: dto.name, category: dto.category, description: dto.description || null, price: dto.price, unit: dto.unit || 'item', stock: dto.stock ?? null, active: dto.active ?? true },
    });
    return { data: this.serialize(product) };
  }

  @Patch(':id')
  async update(@Req() request: { user: { id: string } }, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: ProductDto) {
    const shopId = await this.shopId(request.user.id);
    await this.assertUniqueName(shopId, dto.name, id);
    const changed = await this.prisma.shopProduct.updateMany({
      where: { id, shopId },
      data: { name: dto.name, category: dto.category, description: dto.description || null, price: dto.price, unit: dto.unit || 'item', stock: dto.stock ?? null, ...(dto.active === undefined ? {} : { active: dto.active }) },
    });
    if (!changed.count) throw new NotFoundException('Item was not found');
    return { data: this.serialize(await this.prisma.shopProduct.findUniqueOrThrow({ where: { id } })) };
  }

  /** Items already ordered are hidden instead of deleted, so past orders keep their details. */
  @Delete(':id')
  async remove(@Req() request: { user: { id: string } }, @Param('id', new ParseUUIDPipe()) id: string) {
    const shopId = await this.shopId(request.user.id);
    const product = await this.prisma.shopProduct.findFirst({ where: { id, shopId }, include: { _count: { select: { orderItems: true } } } });
    if (!product) throw new NotFoundException('Item was not found');
    if (product._count.orderItems) {
      await this.prisma.shopProduct.update({ where: { id }, data: { active: false } });
      return { data: { id, deleted: false, hidden: true } };
    }
    await this.prisma.shopProduct.delete({ where: { id } });
    return { data: { id, deleted: true } };
  }
}
