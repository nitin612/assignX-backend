import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';

/**
 * Rate limit per logged-in user instead of per IP (spec §12: "intent 10/min/user").
 *
 * The global throttler runs before authentication, so it can only see the IP. Put this guard
 * AFTER `JwtAuthGuard` on a route (it needs `req.user`) together with `@Throttle(...)` to cap
 * one account no matter how many devices or IPs it uses. Falls back to the IP when there is no user.
 */
@Injectable()
export class UserThrottlerGuard extends ThrottlerGuard {
  protected async getTracker(req: Record<string, unknown>): Promise<string> {
    const userId = (req.user as { sub?: unknown } | undefined)?.sub;
    return typeof userId === 'string' && userId ? `user:${userId}` : String(req.ip ?? 'unknown');
  }
}
