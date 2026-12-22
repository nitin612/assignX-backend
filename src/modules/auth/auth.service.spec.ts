import { Test, TestingModule } from '@nestjs/testing';
import { AuthService } from './auth.service';
import { PrismaService } from '../../database/prisma/prisma.service';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { Role, UserStatus, ClientSegment, OtpPurpose } from '@prisma/client';
import {
  BadRequestException,
  NotImplementedException,
  UnauthorizedException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { TotpUtil } from '../../common/utils/totp.util';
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
        updateMany: jest.fn(),
      },
      refreshToken: {
        create: jest.fn().mockResolvedValue({ id: 'sess-new' }),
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
            getOrThrow: jest.fn().mockReturnValue('test-jwt-secret-0123456789-0123456789'),
            get: jest.fn((key: string) => configValues[key]),
          },
        },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
  });

  /** ConfigService.get values, reset for every test. */
  let configValues: Record<string, string | undefined> = {};
  beforeEach(() => {
    configValues = {};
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

      // PAY-00 P5: refresh token is persisted only as a SHA-256 hash
      const stored = prisma.refreshToken.create.mock.calls[0][0].data.tokenHash;
      expect(stored).toMatch(/^[a-f0-9]{64}$/);
      expect(stored).not.toBe(result.refreshToken);
      expect(stored).toBe(crypto.createHash('sha256').update(result.refreshToken).digest('hex'));
    });

    it.each([Role.QQD, Role.ADMIN, Role.FOUNDER, Role.SUPERVISOR, Role.SUPPORT])(
      'should reject self-registration with internal role %s (PAY-00 P1)',
      async (role) => {
        await expect(
          service.register({
            email: 'attacker@example.com',
            password: 'Password123!',
            role,
          }),
        ).rejects.toThrow(BadRequestException);
        expect(prisma.user.create).not.toHaveBeenCalled();
      },
    );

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

  describe('register without a password (email-code signup)', () => {
    /** The body the AssignX app sends from the last step of the new task form. */
    const form = {
      email: 'new@example.com',
      fullName: 'Jane Doe',
      phoneE164: '+919876543210',
      dateOfBirth: '1998-04-02',
      segment: ClientSegment.BUSINESS,
      businessName: 'Acme',
      acquisitionSource: 'Google',
    };

    beforeEach(() => {
      prisma.user.findFirst.mockResolvedValue(null);
      prisma.user.create.mockResolvedValue({ ...mockUser, passwordHash: null });
      prisma.user.findUnique.mockResolvedValue({ ...mockUser, passwordHash: null });
    });

    it('creates the client without a password and signs them in', async () => {
      prisma.otp.findFirst.mockResolvedValue({ id: 'otp-1' });

      const result = await service.register(form);

      expect(result.accessToken).toBe('test-jwt-token');
      expect(result.refreshToken).toBeDefined();
      const user = prisma.user.create.mock.calls[0][0].data;
      expect(user).toMatchObject({ role: Role.CLIENT, passwordHash: null, firstName: 'Jane' });
      expect(prisma.clientProfile.create.mock.calls[0][0].data).toMatchObject({
        segment: ClientSegment.BUSINESS,
        businessName: 'Acme',
        acquisitionSource: 'Google',
      });
    });

    it.each([
      [true, false],
      [false, true],
      [undefined, true],
    ])('stores notOnWhatsapp=%s as whatsappOptIn=%s', async (notOnWhatsapp, whatsappOptIn) => {
      prisma.otp.findFirst.mockResolvedValue({ id: 'otp-1' });
      await service.register({ ...form, notOnWhatsapp });
      expect(prisma.clientProfile.create.mock.calls[0][0].data.whatsappOptIn).toBe(whatsappOptIn);
    });

    it('accepts only an email verified in the last 30 minutes', async () => {
      prisma.otp.findFirst.mockResolvedValue(null);

      await expect(service.register(form)).rejects.toThrow(/verify your email/);
      expect(prisma.user.create).not.toHaveBeenCalled();

      const { where } = prisma.otp.findFirst.mock.calls[0][0];
      expect(where.email).toBe(form.email);
      expect(where.purpose.in).not.toContain(OtpPurpose.TWO_FACTOR_CHALLENGE);
      const age = Date.now() - where.consumedAt.gt.getTime();
      expect(Math.round(age / 60_000)).toBe(30);
    });

    it.each(['fullName', 'phoneE164', 'dateOfBirth'])('requires %s', async (key) => {
      prisma.otp.findFirst.mockResolvedValue({ id: 'otp-1' });
      await expect(service.register({ ...form, [key]: undefined })).rejects.toThrow(
        BadRequestException,
      );
      expect(prisma.user.create).not.toHaveBeenCalled();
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

    describe('fixed code for local testing (AUTH_DEV_STATIC_OTP)', () => {
      const storedHash = (): string =>
        (prisma.otp.create.mock.calls[0][0] as { data: { codeHash: string } }).data.codeHash;

      beforeEach(() => prisma.otp.create.mockResolvedValue({ id: 'otp-1' }));

      it('issues the fixed code outside production', async () => {
        configValues = { nodeEnv: 'development', 'auth.devStaticOtp': '123123' };
        await service.requestCode({ email: 'test@example.com', purpose: OtpPurpose.LOGIN });
        expect(await bcrypt.compare('123123', storedHash())).toBe(true);
      });

      it('ignores it in production even when set', async () => {
        configValues = { nodeEnv: 'production', 'auth.devStaticOtp': '123123' };
        await service.requestCode({ email: 'test@example.com', purpose: OtpPurpose.LOGIN });
        expect(await bcrypt.compare('123123', storedHash())).toBe(false);
      });

      it('ignores a value that is not 6 digits', async () => {
        configValues = { nodeEnv: 'development', 'auth.devStaticOtp': '1231' };
        await service.requestCode({ email: 'test@example.com', purpose: OtpPurpose.LOGIN });
        expect(await bcrypt.compare('1231', storedHash())).toBe(false);
      });

      it('issues a random code when unset', async () => {
        configValues = { nodeEnv: 'development' };
        await service.requestCode({ email: 'test@example.com', purpose: OtpPurpose.LOGIN });
        expect(await bcrypt.compare('123123', storedHash())).toBe(false);
      });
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

    it('should enable 2FA with a valid TOTP code and return backup codes', async () => {
      const secret = 'JBSWY3DPEHPK3PXP';
      prisma.user.findUnique.mockResolvedValue({ ...mockUser, twoFactorSecret: secret });
      prisma.user.update.mockResolvedValue({});

      const result = await service.enable2FA('user-uuid-1', {
        code: TotpUtil.generateTOTP(secret),
      });
      expect(result.success).toBe(true);
      expect(result.backupCodes).toHaveLength(8);
    });

    it('should NOT accept the old 123456 bypass code (PAY-00 P2)', async () => {
      const secret = 'JBSWY3DPEHPK3PXP';
      const bad = TotpUtil.generateTOTP(secret) === '123456' ? '654321' : '123456';
      prisma.user.findUnique.mockResolvedValue({ ...mockUser, twoFactorSecret: secret });

      await expect(service.enable2FA('user-uuid-1', { code: bad })).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  describe('2FA login challenge (PAY-00 P3)', () => {
    const secret = 'JBSWY3DPEHPK3PXP';
    const tempToken = 'a'.repeat(64);
    const tfaUser = {
      ...mockUser,
      twoFactorEnabled: true,
      twoFactorSecret: secret,
      twoFactorBackupCodes: ['ABCD1234'],
    };
    const validCode = () => TotpUtil.generateTOTP(secret);

    it('login issues a hashed challenge instead of tokens', async () => {
      const hashedPassword = await bcrypt.hash('ValidPassword123!', 10);
      prisma.user.findUnique.mockResolvedValue({ ...tfaUser, passwordHash: hashedPassword });
      prisma.otp.create.mockResolvedValue({});

      const result: any = await service.login({
        email: 'client@example.com',
        password: 'ValidPassword123!',
      });

      expect(result.requires2FA).toBe(true);
      expect(result.accessToken).toBeUndefined();
      const data = prisma.otp.create.mock.calls[0][0].data;
      expect(data.purpose).toBe(OtpPurpose.TWO_FACTOR_CHALLENGE);
      expect(data.codeHash).not.toBe(result.tempToken);
      expect(data.codeHash).toBe(
        crypto.createHash('sha256').update(result.tempToken).digest('hex'),
      );
    });

    it('rejects validation without a matching challenge (401)', async () => {
      prisma.otp.findFirst.mockResolvedValue(null);

      await expect(
        service.validate2FA({ email: 'client@example.com', code: validCode(), tempToken }),
      ).rejects.toThrow(UnauthorizedException);
      expect(prisma.refreshToken.create).not.toHaveBeenCalled();
    });

    it('rejects the former 123456 bypass even with a valid challenge', async () => {
      const bad = validCode() === '123456' ? '654321' : '123456';
      prisma.otp.findFirst.mockResolvedValue({ id: 'c-1', attempts: 0 });
      prisma.user.findUnique.mockResolvedValue(tfaUser);
      prisma.otp.update.mockResolvedValue({});

      await expect(
        service.validate2FA({ email: 'client@example.com', code: bad, tempToken }),
      ).rejects.toThrow(UnauthorizedException);
      expect(prisma.otp.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { attempts: { increment: 1 } } }),
      );
    });

    it('locks the challenge after too many failed attempts', async () => {
      prisma.otp.findFirst.mockResolvedValue({ id: 'c-1', attempts: 5 });

      await expect(
        service.validate2FA({ email: 'client@example.com', code: validCode(), tempToken }),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('issues tokens for a valid code and consumes the challenge once', async () => {
      prisma.otp.findFirst.mockResolvedValue({ id: 'c-1', attempts: 0 });
      prisma.user.findUnique.mockResolvedValue(tfaUser);
      prisma.otp.updateMany.mockResolvedValue({ count: 1 });

      const result: any = await service.validate2FA({
        email: 'client@example.com',
        code: validCode(),
        tempToken,
      });

      expect(result.accessToken).toBe('test-jwt-token');
      expect(prisma.otp.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'c-1', consumedAt: null } }),
      );
    });

    it('rejects a replayed challenge when the atomic consume loses the race', async () => {
      prisma.otp.findFirst.mockResolvedValue({ id: 'c-1', attempts: 0 });
      prisma.user.findUnique.mockResolvedValue(tfaUser);
      prisma.otp.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.validate2FA({ email: 'client@example.com', code: validCode(), tempToken }),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('consumes a backup code on use', async () => {
      prisma.otp.findFirst.mockResolvedValue({ id: 'c-1', attempts: 0 });
      prisma.user.findUnique.mockResolvedValue(tfaUser);
      prisma.otp.updateMany.mockResolvedValue({ count: 1 });
      prisma.user.update.mockResolvedValue({});

      await service.validate2FA({ email: 'client@example.com', code: 'abcd1234', tempToken });
      expect(prisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { twoFactorBackupCodes: [] } }),
      );
    });

    it('does not accept the challenge for a suspended account', async () => {
      prisma.otp.findFirst.mockResolvedValue({ id: 'c-1', attempts: 0 });
      prisma.user.findUnique.mockResolvedValue({ ...tfaUser, status: UserStatus.SUSPENDED });

      await expect(
        service.validate2FA({ email: 'client@example.com', code: validCode(), tempToken }),
      ).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('socialLogin (PAY-00 P4)', () => {
    it('is disabled and never creates or logs in a user from an unverified token', async () => {
      await expect(
        service.socialLogin({
          provider: 'google',
          idToken: 'x'.repeat(20),
          email: 'victim@example.com',
        }),
      ).rejects.toThrow(NotImplementedException);
      expect(prisma.user.findUnique).not.toHaveBeenCalled();
      expect(prisma.user.create).not.toHaveBeenCalled();
    });
  });

  describe('session id in access tokens (W3)', () => {
    it('signs the new access token with the id of the session it created', async () => {
      await service.generateTokens(
        { id: 'user-1', email: 'u@example.com', role: Role.CLIENT, fullName: 'U' },
        true,
      );

      expect(jwtService.signAsync).toHaveBeenCalledWith(
        expect.objectContaining({ sub: 'user-1', sid: 'sess-new' }),
        expect.anything(),
      );
    });

    it('signs a refreshed access token with the id of the session being refreshed', async () => {
      prisma.refreshToken.findUnique = jest.fn().mockResolvedValue({
        id: 'sess-9',
        isRevoked: false,
        expiresAt: new Date(Date.now() + 60_000),
        user: { id: 'user-1', email: 'u@example.com', role: Role.CLIENT, fullName: 'U', status: 'ACTIVE' },
      });

      await service.refreshToken({ refreshToken: 'raw-token' });

      expect(jwtService.signAsync).toHaveBeenCalledWith(
        expect.objectContaining({ sub: 'user-1', sid: 'sess-9' }),
        expect.anything(),
      );
    });
  });

  describe('refresh tokens (PAY-00 P5)', () => {
    it('looks up refresh tokens by their hash, not the raw value', async () => {
      prisma.refreshToken.findUnique = jest.fn().mockResolvedValue(null);

      await expect(service.refreshToken({ refreshToken: 'raw-token' })).rejects.toThrow(
        UnauthorizedException,
      );
      expect(prisma.refreshToken.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { tokenHash: crypto.createHash('sha256').update('raw-token').digest('hex') },
        }),
      );
    });
  });
});
