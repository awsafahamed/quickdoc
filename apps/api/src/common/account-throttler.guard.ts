import { Injectable } from '@nestjs/common';
import { ThrottlerException, ThrottlerGuard } from '@nestjs/throttler';
import { verify } from 'jsonwebtoken';

/**
 * Rate-limits signed-in users per account instead of per IP, so many customers behind one mobile
 * network (carrier NAT) do not share a single budget. The token is verified before it is trusted,
 * so a forged token cannot be used to dodge a limit; anything else falls back to the client IP.
 * Unauthenticated routes (login, register, reset) therefore stay limited per IP.
 */
@Injectable()
export class AccountThrottlerGuard extends ThrottlerGuard {
  protected async getTracker(req: Record<string, any>): Promise<string> {
    const header = String(req.headers?.authorization ?? '');
    if (header.startsWith('Bearer ') && process.env.JWT_SECRET) {
      try {
        const payload = verify(header.slice(7), process.env.JWT_SECRET) as { sub?: string };
        if (payload?.sub) return `user:${payload.sub}`;
      } catch {
        // invalid or expired token: fall through to the IP
      }
    }
    return req.ips?.length ? req.ips[0] : req.ip;
  }

  /** People see this text, so say what to do instead of the library's "ThrottlerException". */
  protected async throwThrottlingException(): Promise<void> {
    throw new ThrottlerException('Too many attempts in a short time. Please wait a minute and try again.');
  }
}
