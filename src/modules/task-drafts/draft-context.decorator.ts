import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { JwtPayload } from '../auth/decorators/current-user.decorator';

/**
 * Who is asking, as worked out by DraftAccessGuard.
 * - user: set when a valid sign-in token was sent (CLIENT or FOUNDER only)
 * - key: the browser's draft key from the ax_draft cookie, when it has a valid format
 * - keyHash: SHA-256 of that key, the only form stored in the database (spec 2.4)
 * Never log any of these.
 */
export interface DraftRequestContext {
  user?: JwtPayload;
  key?: string;
  keyHash?: string;
}

export const DRAFT_CONTEXT_REQUEST_KEY = 'draftContext';

export const DraftContext = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): DraftRequestContext => {
    const request = ctx.switchToHttp().getRequest();
    return (request[DRAFT_CONTEXT_REQUEST_KEY] as DraftRequestContext | undefined) ?? {};
  },
);
