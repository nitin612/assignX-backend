import { Test, TestingModule } from '@nestjs/testing';
import { NotificationsService } from './notifications.service';
import { PrismaService } from '../../database/prisma/prisma.service';
import { NotFoundException } from '@nestjs/common';

describe('NotificationsService', () => {
  let service: NotificationsService;
  let prisma: any;

  beforeEach(async () => {
    prisma = {
      notification: {
        findMany: jest.fn(),
        findFirst: jest.fn(),
        count: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        createMany: jest.fn(),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationsService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    service = module.get<NotificationsService>(NotificationsService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('getNotifications', () => {
    it('should return notifications list with unreadCount', async () => {
      prisma.notification.count
        .mockResolvedValueOnce(2) // totalCount
        .mockResolvedValueOnce(2) // total
        .mockResolvedValueOnce(1); // unreadCount

      prisma.notification.findMany.mockResolvedValue([
        { id: 'n-1', category: 'approvals', isRead: false },
        { id: 'n-2', category: 'work', isRead: true },
      ]);

      const result = await service.getNotifications('user-1', { category: 'all' });
      expect(result.notifications).toHaveLength(2);
      expect(result.unreadCount).toBe(1);
    });
  });

  describe('markAsRead', () => {
    it('should mark single notification as read', async () => {
      prisma.notification.findFirst.mockResolvedValue({ id: 'n-1', isRead: false });
      prisma.notification.update.mockResolvedValue({ id: 'n-1', isRead: true });
      prisma.notification.count.mockResolvedValue(0);

      const result = await service.markAsRead('user-1', 'n-1');
      expect(result.success).toBe(true);
      expect(result.notification.isRead).toBe(true);
    });

    it('should throw NotFoundException if notification does not exist', async () => {
      prisma.notification.findFirst.mockResolvedValue(null);
      await expect(service.markAsRead('user-1', 'invalid')).rejects.toThrow(NotFoundException);
    });
  });

  describe('markAllAsRead', () => {
    it('should mark all unread notifications as read', async () => {
      prisma.notification.updateMany.mockResolvedValue({ count: 5 });

      const result = await service.markAllAsRead('user-1');
      expect(result.success).toBe(true);
      expect(result.unreadCount).toBe(0);
    });
  });
});

