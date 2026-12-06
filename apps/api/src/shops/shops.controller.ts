import { BadRequestException, Body, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsEnum, IsInt, IsNumber, IsOptional, IsUUID, isUUID, Max, Min, ValidateNested } from 'class-validator';
import { PrintPricingService } from '../print/print-pricing.service';
import { DeliverySpeed, PrintColour, PrintPaperSize, PrintSides } from '../print/print.types';
import { ShopsService } from './shops.service';
import { PrismaService } from '../prisma/prisma.service';
import { PrivateObjectStorageService } from '../storage/private-object-storage.service';

function parseLocation(latitude?: string, longitude?: string): { latitude?: number; longitude?: number } {
  if (latitude === undefined && longitude === undefined) return {};
  const lat = Number(latitude);
  const lng = Number(longitude);
  if (
    latitude === undefined || longitude === undefined
    || !latitude.trim() || !longitude.trim()
    || !Number.isFinite(lat) || lat < -90 || lat > 90
    || !Number.isFinite(lng) || lng < -180 || lng > 180
  ) {
    throw new BadRequestException('Both latitude and longitude must be valid coordinates');
  }
  return { latitude: lat, longitude: lng };
}

class ItemQuoteLineDto {
  @IsUUID() productId!: string;
  @IsInt() @Min(1) @Max(500) quantity!: number;
}

class ItemsQuoteDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => ItemQuoteLineDto) products!: ItemQuoteLineDto[];
  @Type(() => Number) @IsNumber() @Min(-90) @Max(90) latitude!: number;
  @Type(() => Number) @IsNumber() @Min(-180) @Max(180) longitude!: number;
  @IsOptional() @IsEnum(DeliverySpeed) deliverySpeed?: DeliverySpeed;
}

@Controller('shops')
export class ShopsController {
  constructor(private readonly shops: ShopsService, private readonly pricing: PrintPricingService, private readonly prisma: PrismaService) {}

  @Get()
  async list(
    @Query('search') search?: string,
    @Query('paperSize') paperSize?: string,
    @Query('colour') colour?: string,
    @Query('lat') latitude?: string,
    @Query('lng') longitude?: string,
  ) {
    const location = parseLocation(latitude, longitude);
    return { data: await this.shops.findEligible(search, paperSize, colour, location.latitude, location.longitude) };
  }

  @Get('directory')
  async directory(@Res({ passthrough: true }) response: Response, @Query('search') search?: string, @Query('lat') latitude?: string, @Query('lng') longitude?: string) {
    response.setHeader('Cache-Control', 'public, max-age=20, stale-while-revalidate=60');
    const location = parseLocation(latitude, longitude);
    return { data: await this.shops.findDirectory(search, location.latitude, location.longitude) };
  }

  @Get(':id/storefront')
  async storefront(@Res({ passthrough: true }) response: Response, @Param('id', new ParseUUIDPipe()) id: string, @Query('lat') latitude?: string, @Query('lng') longitude?: string) {
    response.setHeader('Cache-Control', 'public, max-age=20, stale-while-revalidate=60');
    const location = parseLocation(latitude, longitude);
    return { data: await this.shops.storefront(id, location.latitude, location.longitude) };
  }

  /** Price of items bought from this shop, with delivery to the given point. */
  @Post(':id/quote')
  async itemsQuote(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: ItemsQuoteDto) {
    return {
      data: await this.pricing.calculate({
        pageCount: 0, copies: 1, paperSize: PrintPaperSize.A4, colour: PrintColour.BLACK_WHITE, sides: PrintSides.SINGLE,
        binding: false, stapling: false, lamination: false,
        deliverySpeed: dto.deliverySpeed ?? DeliverySpeed.STANDARD,
        deliveryDistanceKm: 0, deliveryLatitude: dto.latitude, deliveryLongitude: dto.longitude,
        shopId: id, products: dto.products,
      }),
    };
  }

  /** Public shop picture. The URL is versioned (?v=), so browsers and CDNs may cache it for a year. */
  @Get(':id/logo')
  async logo(@Param('id', new ParseUUIDPipe()) id: string, @Res() response: Response) {
    const logo = await this.prisma.shopLogo.findUnique({ where: { shopId: id } });
    if (!logo) throw new NotFoundException('This shop has no picture');
    response.set({ 'Content-Type': logo.mimeType, 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff', 'Content-Length': String(logo.data.length) });
    response.end(Buffer.from(logo.data));
  }

  @Get(':id')
  async get(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query('lat') latitude?: string,
    @Query('lng') longitude?: string,
  ) {
    const location = parseLocation(latitude, longitude);
    return { data: await this.shops.findById(id, location.latitude, location.longitude) };
  }
}

@Controller('catalog')
export class PublicCatalogController {
  constructor(
    private readonly shops: ShopsService,
    private readonly prisma: PrismaService,
    private readonly storage: PrivateObjectStorageService,
  ) {}

  @Get('documents')
  async documents(
    @Query('search') search?: string,
    @Query('shopId') shopId?: string,
    @Query('lat') latitude?: string,
    @Query('lng') longitude?: string,
  ) {
    const location = parseLocation(latitude, longitude);
    if (shopId && !isUUID(shopId)) throw new BadRequestException('Shop ID is invalid');
    return {
      data: await this.shops.findCatalogDocuments(search, location.latitude, location.longitude, shopId),
    };
  }

  @Get('documents/:id/preview-url')
  async previewUrl(@Param('id', new ParseUUIDPipe()) id: string) {
    const document = await this.prisma.shopCatalogDocument.findFirst({
      where: { id, isPublished: true, shop: { status: 'APPROVED' } },
      select: { objectKey: true, name: true },
    });
    if (!document) throw new BadRequestException('Catalogue document was not found');
    return {
      data: { previewUrl: await this.storage.createPreviewUrl(document.objectKey, document.name) },
    };
  }
}
