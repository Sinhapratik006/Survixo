import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';

/**
 * Sends `body` from `senderId` to every platform admin, as a message in their
 * one-to-one conversation (created if needed). Admins read it in
 * /admin/messages, where it counts towards their unread badge.
 * Never throws: a failed notification must not fail the action that caused it.
 * Returns how many admins were messaged.
 */
export async function messageAllAdmins(senderId: string, body: string): Promise<number> {
  let admins: Array<{ id: string }>;
  try {
    admins = await prisma.user.findMany({
      where: { role: 'ADMIN', deletedAt: null, id: { not: senderId } },
      select: { id: true },
    });
  } catch (err) {
    logger.error({ err }, 'could not load admins to notify');
    return 0;
  }
  if (admins.length === 0) {
    logger.warn({ senderId }, 'no admin users to notify');
    return 0;
  }

  let sent = 0;
  for (const admin of admins) {
    try {
      const existing = await prisma.conversation.findFirst({
        where: { AND: [{ participants: { some: { id: senderId } } }, { participants: { some: { id: admin.id } } }] },
        orderBy: { updatedAt: 'desc' },
        select: { id: true },
      });
      if (existing) {
        await prisma.$transaction([
          prisma.message.create({ data: { conversationId: existing.id, senderId, body } }),
          prisma.conversation.update({ where: { id: existing.id }, data: { updatedAt: new Date() } }),
        ]);
      } else {
        await prisma.conversation.create({
          data: {
            participants: { connect: [{ id: senderId }, { id: admin.id }] },
            messages: { create: { senderId, body } },
          },
        });
      }
      sent++;
    } catch (err) {
      logger.error({ err, adminId: admin.id }, 'failed to message admin');
    }
  }
  return sent;
}
