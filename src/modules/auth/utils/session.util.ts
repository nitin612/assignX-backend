import { PrismaService } from '../../../database/prisma/prisma.service';

/**
 * A signed-in device session is one refresh-token row. Access tokens carry its id
 * as the `sid` claim, so signing out a device (or changing the password) takes
 * effect on the next request instead of when the access token expires.
 *
 * Tokens issued before `sid` existed have no claim and are accepted until they
 * expire (at most one day).
 */
export async function isSessionActive(
  prisma: PrismaService,
  payload: { sub: string; sid?: string },
): Promise<boolean> {
  if (!payload.sid) return true;

  const session = await prisma.refreshToken.findUnique({
    where: { id: payload.sid },
    select: { userId: true, isRevoked: true, expiresAt: true },
  });

  return (
    !!session &&
    session.userId === payload.sub &&
    !session.isRevoked &&
    session.expiresAt > new Date()
  );
}
