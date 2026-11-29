import { BadRequestException } from '@nestjs/common';

/** Largest picture accepted. The shop portal resizes to 512px before upload, so real files are ~30-80 KB. */
export const MAX_SHOP_LOGO_BYTES = 1024 * 1024;

/** Public, versioned path of a shop's picture (relative to the API base), or null when it has none. */
export function shopLogoPath(shop: { id: string; logoUpdatedAt?: Date | null }): string | null {
  return shop.logoUpdatedAt ? `/shops/${shop.id}/logo?v=${shop.logoUpdatedAt.getTime()}` : null;
}

/** Identify the image from its bytes; the browser-reported content type is not trusted. */
export function detectShopLogoType(body: unknown): 'image/jpeg' | 'image/png' | 'image/webp' {
  if (!Buffer.isBuffer(body) || body.length === 0) throw new BadRequestException('Choose a picture to upload');
  if (body.length > MAX_SHOP_LOGO_BYTES) throw new BadRequestException('Use a picture smaller than 1 MB');
  if (body[0] === 0xff && body[1] === 0xd8 && body[2] === 0xff) return 'image/jpeg';
  if (body.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (body.subarray(0, 4).toString('latin1') === 'RIFF' && body.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  throw new BadRequestException('Use a JPEG, PNG or WebP picture');
}
