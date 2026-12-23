import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { JwtPayload } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { DRAFT_CONTEXT_REQUEST_KEY, DraftRequestContext } from './draft-context.decorator';
import { DRAFT_COOKIE_NAME, hashDraftKey, readDraftKey } from './draft-identity.service';

/** Spec 1.2 and 1.4: only clients, and founders who can use everything. */
const ALLOWED_ROLES: readonly string[] = [Role.CLIENT, Role.FOUNDER];

/**
 * Sign-in is optional on draft routes.
 * - A valid Bearer token is checked exactly like JwtAuthGuard (signature, account not
 *   suspended or removed, session still active), by calling that guard.
 * - No token, or an invalid one: the request goes on as a guest.
 * - A signed-in role other than CLIENT or FOUNDER gets 403 "access denied" (spec 1.4).
 * It also reads the browser's draft key from the ax_draft cookie.
 * Do not mark draft routes @Public(): JwtAuthGuard skips its checks on public routes.
 */
@Injectable()
export class DraftAccessGuard implements CanActivate {
  constructor(private readonly jwtGuard: JwtAuthGuard) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    let user: JwtPayload | undefined;

    if (request.headers?.authorization) {
      try {
        await this.jwtGuard.canActivate(context);
        user = request.user as JwtPayload | undefined;
      } catch (error) {
        if (!(error instanceof UnauthorizedException)) throw error;
        delete request.user;
      }
    }

    if (user && !ALLOWED_ROLES.includes(user.role)) {
      throw new ForbiddenException('access denied');
    }

    const key = readDraftKey(request.cookies?.[DRAFT_COOKIE_NAME]);
    const draftContext: DraftRequestContext = {
      ...(user && { user }),
      ...(key && { key, keyHash: hashDraftKey(key) }),
    };
    request[DRAFT_CONTEXT_REQUEST_KEY] = draftContext;
    return true;
  }
}
