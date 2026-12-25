import { Prisma } from '@prisma/client';

/**
 * Which of these tasks have client-chat messages the reader has not read yet.
 * Same rule as ChatInboxService.getInbox: client channel, visible to the reader, not sent by
 * them, and newer than their chat_reads time. As in chat, a held message is visible to staff
 * only, so the reader's role is looked up in the same query.
 * The caller must already have checked that the reader may open the tasks.
 */
export async function unreadProjectIds(
  prisma: Pick<Prisma.TransactionClient, '$queryRaw'>,
  userId: string,
  projectIds: string[],
): Promise<Set<string>> {
  if (projectIds.length === 0) return new Set();
  const ids = Prisma.join(projectIds.map((id) => Prisma.sql`${id}::uuid`));
  const rows = await prisma.$queryRaw<{ project_id: string }[]>`
    SELECT DISTINCT m.project_id
    FROM messages m
    JOIN users u ON u.id = ${userId}::uuid
    LEFT JOIN chat_reads r
      ON r.user_id = u.id AND r.project_id = m.project_id AND r.channel = m.channel
    WHERE m.project_id IN (${ids}) AND m.channel = 'CLIENT'
      AND (m.state IN ('DELIVERED', 'APPROVED')
        OR (m.state = 'HELD' AND u.role NOT IN ('CLIENT', 'DOER')))
      AND (m.sender_id IS NULL OR m.sender_id <> u.id)
      AND (r.last_read_at IS NULL OR m.created_at > r.last_read_at)`;
  return new Set(rows.map((r) => r.project_id));
}
