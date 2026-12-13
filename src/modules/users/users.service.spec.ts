import { Test, TestingModule } from '@nestjs/testing';
import { UsersService } from './users.service';
import { PrismaService } from '../../database/prisma/prisma.service';
import { NotFoundException, BadRequestException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';

describe('UsersService', () => {
  let service: UsersService;
  let prisma: any;

  const mockUser = {
    id: 'user-123',
    email: 'alex.vance@apexgroup.com',
    fullName: 'Alex Vance',
    firstName: 'Alex',
    lastName: 'Vance',
    phoneE164: '+919820055112',
    designation: 'Managing Director',
    department: 'Executive Operations',
    timezone: 'Asia/Kolkata (IST +5:30)',
    passwordHash: 'hashed-pwd',
    clientProfile: {
      businessName: 'Apex Hospitality Group Pvt. Ltd.',
      gstin: '27AABCA1234F1Z8',
      registeredAddress: 'Level 14, Tower B, Lower Parel',
      city: 'Mumbai',
      country: 'India',
      website: 'https://apexgroup.com',
      currency: 'INR (₹)',
      milestoneNotify: true,
      supervisorMessageNotify: true,
      paymentInvoiceNotify: true,
      weeklyDigestNotify: false,
    },
  };

  beforeEach(async () => {
    prisma = {
      user: {
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      clientProfile: {
        findUnique: jest.fn(),
        upsert: jest.fn(),
      },
      refreshToken: {
        findMany: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      $transaction: jest.fn(async (cb) => {
        if (Array.isArray(cb)) return Promise.all(cb);
        return cb(prisma);
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    service = module.get<UsersService>(UsersService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('getMe', () => {
    it('never returns credentials or payout secrets (PAY-00 P7)', async () => {
      prisma.user.findUnique.mockResolvedValue({
        ...mockUser,
        twoFactorSecret: 'SECRET',
        twoFactorBackupCodes: ['ABCD1234'],
        doerProfile: {
          doerCode: 'R-1042',
          payoutDetailsEncrypted: 'ciphertext',
          panHash: 'hash',
          level: 1,
        },
      });

      const result: any = await service.getMe('user-123');
      const serialized = JSON.stringify(result);

      expect(serialized).not.toContain('payoutDetailsEncrypted');
      expect(serialized).not.toContain('ciphertext');
      expect(serialized).not.toContain('panHash');
      expect(serialized).not.toContain('passwordHash');
      expect(serialized).not.toContain('twoFactorSecret');
      expect(serialized).not.toContain('twoFactorBackupCodes');
      expect(result.doerProfile.doerCode).toBe('R-1042');
    });

    it('should return user profile with enterprise tier and account manager', async () => {
      prisma.user.findUnique.mockResolvedValue(mockUser);

      const result = await service.getMe('user-123');
      expect(result.id).toBe('user-123');
      expect(result.clientTier).toBe('ENTERPRISE');
      expect(result.accountManager.name).toBe('Arjun Mehta');
      expect((result as any).passwordHash).toBeUndefined();
    });

    it('should throw NotFoundException if user does not exist', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      await expect(service.getMe('invalid-id')).rejects.toThrow(NotFoundException);
    });
  });

  describe('updatePersonalInfo', () => {
    it('should update personal information', async () => {
      prisma.user.findUnique.mockResolvedValue(mockUser);
      prisma.user.update.mockResolvedValue({
        ...mockUser,
        designation: 'Group CEO',
      });

      const result = await service.updatePersonalInfo('user-123', {
        designation: 'Group CEO',
      });

      expect(result.success).toBe(true);
      expect(result.user.designation).toBe('Group CEO');
    });
  });

  describe('getSessions', () => {
    it('marks only the session the request was made from as current (W2)', async () => {
      prisma.refreshToken.findMany.mockResolvedValue([
        { id: 'newest', userAgent: null, ipAddress: null },
        { id: 'mine', userAgent: null, ipAddress: null },
      ]);

      const result = await service.getSessions('user-123', 'mine');

      expect(result.find((s) => s.id === 'mine')?.isCurrent).toBe(true);
      expect(result.find((s) => s.id === 'newest')?.isCurrent).toBe(false);
    });
  });

  describe('revokeSession', () => {
    it('only looks up active (not signed-out, not expired) sessions of this user (W10)', async () => {
      prisma.refreshToken.findFirst.mockResolvedValue(null);

      await expect(service.revokeSession('user-123', 'sess-1')).rejects.toThrow(
        NotFoundException,
      );

      const where = prisma.refreshToken.findFirst.mock.calls[0][0].where;
      expect(where).toMatchObject({ id: 'sess-1', userId: 'user-123', isRevoked: false });
      expect(where.expiresAt.gt).toBeInstanceOf(Date);
    });

    it('signs out an active session', async () => {
      prisma.refreshToken.findFirst.mockResolvedValue({ id: 'sess-1', userId: 'user-123' });
      prisma.refreshToken.update.mockResolvedValue({});

      const result = await service.revokeSession('user-123', 'sess-1');

      expect(result.success).toBe(true);
      expect(prisma.refreshToken.update).toHaveBeenCalledWith({
        where: { id: 'sess-1' },
        data: { isRevoked: true },
      });
    });
  });

  describe('changePassword', () => {
    it('should verify current password and update new password', async () => {
      const hashed = await bcrypt.hash('OldSecret123!', 10);
      prisma.user.findUnique.mockResolvedValue({
        ...mockUser,
        passwordHash: hashed,
      });
      prisma.user.update.mockResolvedValue({});

      const result = await service.changePassword('user-123', {
        currentPassword: 'OldSecret123!',
        newPassword: 'NewSecret12345!',
      });

      expect(result.success).toBe(true);
      expect(prisma.user.update).toHaveBeenCalled();
    });

    it('signs out every other device but keeps the current one (W4)', async () => {
      const hashed = await bcrypt.hash('OldSecret123!', 10);
      prisma.user.findUnique.mockResolvedValue({ ...mockUser, passwordHash: hashed });
      prisma.user.update.mockResolvedValue({});
      prisma.refreshToken.updateMany = jest.fn().mockResolvedValue({ count: 2 });

      const result = await service.changePassword(
        'user-123',
        { currentPassword: 'OldSecret123!', newPassword: 'NewSecret12345!' },
        'current-sess',
      );

      expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
        where: { userId: 'user-123', isRevoked: false, id: { not: 'current-sess' } },
        data: { isRevoked: true },
      });
      expect(result.otherSessionsSignedOut).toBe(2);
    });

    it('signs out all devices when the current session is unknown (W4)', async () => {
      const hashed = await bcrypt.hash('OldSecret123!', 10);
      prisma.user.findUnique.mockResolvedValue({ ...mockUser, passwordHash: hashed });
      prisma.user.update.mockResolvedValue({});
      prisma.refreshToken.updateMany = jest.fn().mockResolvedValue({ count: 3 });

      await service.changePassword('user-123', {
        currentPassword: 'OldSecret123!',
        newPassword: 'NewSecret12345!',
      });

      expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
        where: { userId: 'user-123', isRevoked: false },
        data: { isRevoked: true },
      });
    });

    it('does not sign anyone out when the current password is wrong (W4)', async () => {
      const hashed = await bcrypt.hash('OldSecret123!', 10);
      prisma.user.findUnique.mockResolvedValue({ ...mockUser, passwordHash: hashed });
      prisma.refreshToken.updateMany = jest.fn();

      await expect(
        service.changePassword('user-123', {
          currentPassword: 'WrongPassword!',
          newPassword: 'NewSecret12345!',
        }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.refreshToken.updateMany).not.toHaveBeenCalled();
    });

    it('should reject if current password is wrong', async () => {
      const hashed = await bcrypt.hash('OldSecret123!', 10);
      prisma.user.findUnique.mockResolvedValue({
        ...mockUser,
        passwordHash: hashed,
      });

      await expect(
        service.changePassword('user-123', {
          currentPassword: 'WrongPassword!',
          newPassword: 'NewSecret12345!',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
