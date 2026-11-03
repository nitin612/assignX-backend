import { Test, TestingModule } from '@nestjs/testing';
import { AuthService } from './auth.service';
import { PrismaService } from '../../database/prisma/prisma.service';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { Role, UserStatus, ClientSegment, OtpPurpose } from '@prisma/client';
import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';

describe('AuthService', () => {
  let service: AuthService;
  let prisma: any;
  let jwtService: any;

  const mockUser = {
    id: 'user-uuid-1',
    email: 'client@example.com',
    phoneE164: '+919876543210',
    fullName: 'Test Client',
    dateOfBirth: new Date('2000-01-01'),
    passwordHash: 'hashed-password',
    role: Role.CLIENT,
    status: UserStatus.ACTIVE,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
  };

  beforeEach(async () => {
    prisma = {
      user: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      passwordResetToken: {
        create: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
      },
      clientProfile: {
        create: jest.fn(),
      },
      doerProfile: {
        create: jest.fn(),
      },
      otp: {
        create: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
      },
      refreshToken: {
        create: jest.fn(),
        findUnique: jest.fn(),
        updateMany: jest.fn(),
      },
      auditLog: {
        create: jest.fn(),
      },
      $transaction: jest.fn(async (callback) => callback(prisma)),
    };

    jwtService = {
      signAsync: jest.fn().mockResolvedValue('test-jwt-token'),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: PrismaService, useValue: prisma },
        { provide: JwtService, useValue: jwtService },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string, defaultVal: any) => defaultVal),
          },
        },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('register', () => {
    it('should successfully register a CLIENT and create a client profile', async () => {
      prisma.user.findFirst.mockResolvedValue(null);
      prisma.user.create.mockResolvedValue(mockUser);
      prisma.user.findUnique.mockResolvedValue(mockUser);
      prisma.clientProfile.create.mockResolvedValue({ id: 'cp-1' });

      const result = await service.register({
        email: 'client@example.com',
        phoneE164: '+919876543210',
        fullName: 'Test Client',
        dateOfBirth: '2000-01-01',
        password: 'Password123!',
        role: Role.CLIENT,
        segment: ClientSegment.INDIVIDUAL,
      });

      expect(result.message).toBe('Registration successful');
      expect(result.accessToken).toBe('test-jwt-token');
      expect(result.user.email).toBe('client@example.com');
      expect(result.user.passwordHash).toBeUndefined();
      expect(prisma.clientProfile.create).toHaveBeenCalled();
    });

    it('should reject registration if user is under 18 (BR-027)', async () => {
      const underAgeDate = new Date();
      underAgeDate.setFullYear(underAgeDate.getFullYear() - 16);

      await expect(
        service.register({
          email: 'minor@example.com',
          phoneE164: '+919876543211',
          fullName: 'Minor User',
          dateOfBirth: underAgeDate.toISOString().split('T')[0],
          password: 'Password123!',
          role: Role.CLIENT,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reject cross-surface registration if email is already registered on another surface (BR-026)', async () => {
      prisma.user.findFirst.mockResolvedValue({
        id: 'doer-1',
        email: 'client@example.com',
        phoneE164: '+919999999999',
        role: Role.DOER,
      });

      await expect(
        service.register({
          email: 'client@example.com',
          phoneE164: '+919876543210',
          fullName: 'Test Client',
          dateOfBirth: '2000-01-01',
          password: 'Password123!',
          role: Role.CLIENT,
        }),
      ).rejects.toThrow(/already registered on our expert platform/);
    });
  });

  describe('login', () => {
    it('should login with correct email and password', async () => {
      const hashedPassword = await bcrypt.hash('ValidPassword123!', 10);
      prisma.user.findUnique.mockResolvedValue({
        ...mockUser,
        passwordHash: hashedPassword,
      });

      const result = await service.login({
        email: 'client@example.com',
        password: 'ValidPassword123!',
      });

      expect((result as any).message).toBe('Login successful');
      expect((result as any).accessToken).toBe('test-jwt-token');
      expect((result as any).user.email).toBe('client@example.com');
    });

    it('should reject login with wrong password', async () => {
      const hashedPassword = await bcrypt.hash('ValidPassword123!', 10);
      prisma.user.findUnique.mockResolvedValue({
        ...mockUser,
        passwordHash: hashedPassword,
      });

      await expect(
        service.login({
          email: 'client@example.com',
          password: 'WrongPassword!',
        }),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('should reject login for suspended account', async () => {
      prisma.user.findUnique.mockResolvedValue({
        ...mockUser,
        status: UserStatus.SUSPENDED,
      });

      await expect(
        service.login({
          email: 'client@example.com',
          password: 'ValidPassword123!',
        }),
      ).rejects.toThrow(/suspended or removed/);
    });
  });

  describe('request-code and verify-code', () => {
    it('should request an OTP code with identical generic response', async () => {
      prisma.otp.create.mockResolvedValue({ id: 'otp-1' });

      const result = await service.requestCode({
        email: 'test@example.com',
        purpose: OtpPurpose.LOGIN,
      });

      expect(result.success).toBe(true);
      expect(result.message).toContain('verification code has been sent');
    });

    it('should verify OTP code for existing user and return tokens', async () => {
      const codeHash = await bcrypt.hash('123456', 6);
      prisma.otp.findFirst.mockResolvedValue({
        id: 'otp-1',
        email: 'client@example.com',
        codeHash,
        attempts: 0,
        expiresAt: new Date(Date.now() + 60000),
      });
      prisma.otp.update.mockResolvedValue({});
      prisma.user.findUnique.mockResolvedValue(mockUser);

      const result = await service.verifyCode({
        email: 'client@example.com',
        code: '123456',
        purpose: OtpPurpose.LOGIN,
      });

      expect(result.verified).toBe(true);
      expect(result.userExists).toBe(true);
      if (result.userExists) {
        expect((result as any).accessToken).toBe('test-jwt-token');
      }
    });
  });

  describe('checkIdentity', () => {
    it('should return available: true when identity is unused', async () => {
      prisma.user.findFirst.mockResolvedValue(null);

      const result = await service.checkIdentity({ email: 'new@example.com' });
      expect(result.available).toBe(true);
    });

    it('should return available: false when email is already registered', async () => {
      prisma.user.findFirst.mockResolvedValue({
        email: 'existing@example.com',
        phoneE164: '+919876543210',
        role: Role.DOER,
      });

      const result = await service.checkIdentity({ email: 'existing@example.com' });
      expect(result.available).toBe(false);
      expect(result.registeredRole).toBe(Role.DOER);
    });
  });

  describe('forgotPassword and resetPassword', () => {
    it('should create reset token when user exists', async () => {
      prisma.user.findUnique.mockResolvedValue(mockUser);
      prisma.passwordResetToken = { create: jest.fn().mockResolvedValue({ id: 'pr-1' }) };

      const result = await service.forgotPassword({ email: 'client@example.com' });
      expect(result.success).toBe(true);
      expect(prisma.passwordResetToken.create).toHaveBeenCalled();
    });
  });

  describe('twoFactor', () => {
    it('should setup 2FA generating secret and qr url', async () => {
      prisma.user.findUnique.mockResolvedValue(mockUser);
      prisma.user.update.mockResolvedValue({});

      const result = await service.setup2FA('user-uuid-1');
      expect(result.secret).toBeDefined();
      expect(result.otpAuthUrl).toContain('otpauth://totp/AssignX');
      expect(result.qrCodeUrl).toContain('create-qr-code');
    });

    it('should enable 2FA with valid code and return backup codes', async () => {
      prisma.user.findUnique.mockResolvedValue({
        ...mockUser,
        twoFactorSecret: 'JBSWY3DPEHPK3PXP',
      });
      prisma.user.update.mockResolvedValue({});

      const result = await service.enable2FA('user-uuid-1', { code: '123456' });
      expect(result.success).toBe(true);
      expect(result.backupCodes).toHaveLength(8);
    });
  });
});
