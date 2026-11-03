import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma/prisma.service';
import { QueryNotificationsDto } from './dto/query-notifications.dto';

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Get paginated notifications with category filtering and unread count
   */
  async getNotifications(userId: string, query: QueryNotificationsDto) {
    const page = query.page || 1;
    const limit = query.limit || 20;
    const skip = (page - 1) * limit;

    const where: any = { userId };
    if (query.category && query.category !== 'all') {
      where.category = query.category;
    }

    // Check count and seed demo notifications if totally empty
    const totalCount = await this.prisma.notification.count({ where: { userId } });
    if (totalCount === 0) {
      await this.seedDemoNotifications(userId);
    }

    const [notifications, total, unreadCount] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.notification.count({ where }),
      this.prisma.notification.count({ where: { userId, isRead: false } }),
    ]);

    return {
      notifications,
      unreadCount,
      total,
      page,
      limit,
    };
  }

  /**
   * Mark single notification as read
   */
  async markAsRead(userId: string, notificationId: string) {
    const notification = await this.prisma.notification.findFirst({
      where: { id: notificationId, userId },
    });

    if (!notification) {
      throw new NotFoundException('Notification not found');
    }

    const updated = await this.prisma.notification.update({
      where: { id: notificationId },
      data: { isRead: true },
    });

    const unreadCount = await this.prisma.notification.count({
      where: { userId, isRead: false },
    });

    return {
      success: true,
      notification: updated,
      unreadCount,
    };
  }

  /**
   * Mark all notifications as read
   */
  async markAllAsRead(userId: string) {
    await this.prisma.notification.updateMany({
      where: { userId, isRead: false },
      data: { isRead: true },
    });

    return {
      success: true,
      message: 'All notifications marked as read',
      unreadCount: 0,
    };
  }

  /**
   * Helper: Seed a few standard enterprise notifications for new accounts
   */
  private async seedDemoNotifications(userId: string) {
    const demoItems = [
      {
        userId,
        category: 'approvals',
        title: 'Milestone 2 Deliverables Ready for Review',
        message: 'Your supervisor has completed the API integration sprint and submitted deliverables for signoff.',
        projectTitle: 'Hotel PMS & Booking Engine API',
        actionRoute: '/work',
        isRead: false,
      },
      {
        userId,
        category: 'work',
        title: 'Supervisor Progress Update Posted',
        message: 'Arjun Mehta posted milestone velocity benchmarks for October.',
        projectTitle: 'Hotel PMS & Booking Engine API',
        actionRoute: '/work',
        isRead: false,
      },
      {
        userId,
        category: 'messages',
        title: 'New Message from Domain Lead',
        message: 'Hey Alex, we have resolved the edge cases in the payment gateway callback.',
        projectTitle: 'Hotel PMS & Booking Engine API',
        actionRoute: '/messages',
        isRead: false,
      },
      {
        userId,
        category: 'payments',
        title: 'GST Tax Invoice Ready',
        message: 'Tax Invoice #INV-2026-081 is available for download in your billing area.',
        actionRoute: '/payments',
        isRead: true,
      },
    ];

    await this.prisma.notification.createMany({
      data: demoItems,
    });
  }
}

