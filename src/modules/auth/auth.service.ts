import {
  Injectable,
  BadRequestException,
  UnauthorizedException,
  Logger,
  NotFoundException,
  NotImplementedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../../database/prisma/prisma.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { RequestCodeDto } from './dto/request-code.dto';
import { VerifyCodeDto } from './dto/verify-code.dto';
import { CheckIdentityDto } from './dto/check-identity.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { SocialLoginDto } from './dto/social-login.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { TwoFactorEnableDto, TwoFactorValidateDto } from './dto/two-factor.dto';
import { Role, UserStatus, OtpPurpose, Prisma } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';
import { TotpUtil } from '../../common/utils/totp.util';
import {
  EMAIL_VERIFIED_TTL_MS,
  PUBLIC_OTP_PURPOSES,
  PUBLIC_SIGNUP_ROLES,
  TWO_FACTOR_CHALLENGE_TTL_MS,
  TWO_FACTOR_MAX_ATTEMPTS,
} from './auth.constants';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  /**
   * Register a user, either with a password or, without one, right after the email was verified
   * with a code (/auth/verify-code answered `userExists: false`).
   */
  async register(dto: RegisterDto) {
    const role = dto.role || Role.CLIENT;

    // Public signup may only create CLIENT or DOER accounts. Internal roles are appointed
    // from AdminX (PRD FR-AX-003) and must never be self-assignable.
    if (!PUBLIC_SIGNUP_ROLES.includes(role)) {
      throw new BadRequestException('Invalid role for registration.');
    }

    // 1. Enforce BR-027: Age must be 18+ if dateOfBirth is provided
    if (dto.dateOfBirth) {
      this.validateAge(dto.dateOfBirth, role);
    }

    if (!dto.password) {
      await this.assertCodeSignupAllowed(dto);
    }

    // 2. Enforce BR-026: Cross-surface identity uniqueness
    await this.checkCrossSurfaceUniqueness(dto.email, dto.phoneE164, role);

    // 3. Resolve names
    const resolvedFullName = (dto.fullName || dto.name || '').trim();
    let firstName = dto.firstName;
    let lastName = dto.lastName;

    if (!firstName && resolvedFullName) {
      const parts = resolvedFullName.split(' ');
      firstName = parts[0];
      lastName = parts.slice(1).join(' ') || undefined;
    }

    // 4. Hash password (none for an email-code signup)
    const passwordHash = dto.password ? await bcrypt.hash(dto.password, 10) : null;

    // 5. Create user and role profile in a transaction
    const user = await this.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const newUser = await tx.user.create({
        data: {
          email: dto.email,
          phoneE164: dto.phoneE164 || null,
          fullName: resolvedFullName || null,
          firstName: firstName || null,
          lastName: lastName || null,
          designation: dto.designation || null,
          department: dto.department || null,
          timezone: dto.timezone || 'Asia/Kolkata (IST +5:30)',
          dateOfBirth: dto.dateOfBirth ? new Date(dto.dateOfBirth) : null,
          passwordHash,
          role,
          status: UserStatus.ACTIVE,
        },
      });

      // Role-specific profile initialization
      if (role === Role.CLIENT) {
        const referralCode = `AX-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        await tx.clientProfile.create({
          data: {
            userId: newUser.id,
            segment: dto.segment,
            businessName: dto.businessName,
            gstin: dto.gstin,
            currency: dto.currency || 'INR',
            acquisitionSource: dto.acquisitionSource,
            whatsappOptIn: !dto.notOnWhatsapp,
            referralCode,
          },
        });
      } else if (role === Role.DOER) {
        const doerCode = `R-${Math.floor(1000 + Math.random() * 9000)}`;
        await tx.doerProfile.create({
          data: {
            userId: newUser.id,
            doerCode,
            fields: dto.fields || [],
            subCategories: dto.subCategories || [],
            experienceTier: dto.experienceTier,
            yearsExperience: dto.yearsExperience,
          },
        });
      }

      // Record audit log
      await tx.auditLog.create({
        data: {
          actorId: newUser.id,
          role: newUser.role,
          action: 'USER_REGISTERED',
          targetType: 'USER',
          targetId: newUser.id,
          afterJson: {
            email: newUser.email,
            role: newUser.role,
            fullName: newUser.fullName,
          },
        },
      });

      return newUser;
    });

    const fullUser = await this.prisma.user.findUnique({
      where: { id: user.id },
      include: { clientProfile: true, doerProfile: true },
    });

    // 6. Generate auth tokens (default 30 days for registration)
    const tokens = await this.generateTokens(user, true);

    return {
      message: 'Registration successful',
      user: this.sanitizeUser(fullUser || user),
      ...tokens,
    };
  }

  /**
   * Login with email and password
   */
  async login(dto: LoginDto) {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
      include: {
        clientProfile: true,
        doerProfile: true,
      },
    });

    if (!user || !user.passwordHash) {
      throw new UnauthorizedException('Invalid email or password');
    }

    if (user.status === UserStatus.SUSPENDED || user.status === UserStatus.REMOVED) {
      throw new UnauthorizedException(
        'This account has been suspended or removed. Please contact support.',
      );
    }

    // Optional surface check
    if (dto.expectedRole && user.role !== dto.expectedRole) {
      throw new UnauthorizedException(
        `This portal is restricted to ${dto.expectedRole} accounts. This account is registered as ${user.role}.`,
      );
    }

    const isMatch = await bcrypt.compare(dto.password, user.passwordHash);
    if (!isMatch) {
      throw new UnauthorizedException('Invalid email or password');
    }

    // 2FA Challenge: if enabled, do not issue full tokens yet
    if (user.twoFactorEnabled) {
      const tempToken = crypto.randomBytes(32).toString('hex');
      await this.prisma.otp.create({
        data: {
          email: user.email,
          codeHash: this.sha256(tempToken),
          purpose: OtpPurpose.TWO_FACTOR_CHALLENGE,
          expiresAt: new Date(Date.now() + TWO_FACTOR_CHALLENGE_TTL_MS),
        },
      });
      return {
        requires2FA: true,
        tempToken,
        email: user.email,
        message: 'Two-factor authentication code required',
      };
    }

    const rememberMe = dto.rememberMe !== false;
    const tokens = await this.generateTokens(user, rememberMe);

    return {
      message: 'Login successful',
      user: this.sanitizeUser(user),
      ...tokens,
    };
  }

  /**
   * Social login (Google / GitHub).
   * Disabled until provider ID tokens are verified server-side: the previous implementation
   * trusted the caller-supplied email, which allowed logging in as any address.
   */
  async socialLogin(_dto: SocialLoginDto): Promise<never> {
    throw new NotImplementedException('Social login is not available yet.');
  }

  /**
   * Request passwordless OTP code (PRD 18.1: identical response regardless of account existence)
   */
  async requestCode(dto: RequestCodeDto) {
    const purpose = dto.purpose || OtpPurpose.LOGIN;
    const code = this.devStaticOtp() ?? crypto.randomInt(100000, 1000000).toString();
    const codeHash = await bcrypt.hash(code, 6);
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

    await this.prisma.otp.create({
      data: {
        email: dto.email,
        codeHash,
        purpose,
        expiresAt,
      },
    });

    // For development convenience, log the generated OTP
    this.logger.log(`[AUTH-DEV] OTP code for ${dto.email} (${purpose}): ${code}`);

    return {
      success: true,
      message: 'If the email is valid, a 6-digit verification code has been sent.',
    };
  }

  /**
   * Fixed code for local testing (AUTH_DEV_STATIC_OTP). Never used in production, even if set.
   */
  private devStaticOtp(): string | undefined {
    if (this.configService.get<string>('nodeEnv') === 'production') return undefined;
    const code = this.configService.get<string>('auth.devStaticOtp');
    return code && /^\d{6}$/.test(code) ? code : undefined;
  }

  /**
   * Verify passwordless OTP code and authenticate or verify email
   */
  async verifyCode(dto: VerifyCodeDto) {
    const purpose = dto.purpose || OtpPurpose.LOGIN;

    const latestOtp = await this.prisma.otp.findFirst({
      where: {
        email: dto.email,
        purpose,
        consumedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!latestOtp) {
      throw new BadRequestException('Verification code is invalid or has expired.');
    }

    if (latestOtp.attempts >= 5) {
      throw new BadRequestException('Too many failed attempts. Please request a new code.');
    }

    const isMatch = await bcrypt.compare(dto.code, latestOtp.codeHash);
    if (!isMatch) {
      await this.prisma.otp.update({
        where: { id: latestOtp.id },
        data: { attempts: { increment: 1 } },
      });
      throw new BadRequestException('Invalid verification code.');
    }

    // Mark code as consumed
    await this.prisma.otp.update({
      where: { id: latestOtp.id },
      data: { consumedAt: new Date() },
    });

    // Check if account already exists
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
      include: {
        clientProfile: true,
        doerProfile: true,
      },
    });

    if (user) {
      if (user.status !== UserStatus.ACTIVE) {
        throw new UnauthorizedException('Account is not active or has been suspended.');
      }
      const tokens = await this.generateTokens(user, true);
      return {
        verified: true,
        userExists: true,
        user: this.sanitizeUser(user),
        ...tokens,
      };
    }

    return {
      verified: true,
      userExists: false,
      email: dto.email,
      message: 'Email verified. Please complete your registration.',
    };
  }

  /**
   * Request password reset token
   */
  async forgotPassword(dto: ForgotPasswordDto) {
    const user = await this.prisma.user.findUnique({ where: { email: dto.email } });

    if (user) {
      const rawToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
      const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

      await this.prisma.passwordResetToken.create({
        data: {
          email: user.email,
          tokenHash,
          expiresAt,
        },
      });

      this.logger.log(`[AUTH-DEV] Password reset link for ${dto.email}: token=${rawToken}`);
    }

    return {
      success: true,
      message: 'If that email address is in our database, we have sent instructions to reset your password.',
    };
  }

  /**
   * Reset password using reset token
   */
  async resetPassword(dto: ResetPasswordDto) {
    const tokenHash = crypto.createHash('sha256').update(dto.token).digest('hex');

    const resetRecord = await this.prisma.passwordResetToken.findFirst({
      where: {
        tokenHash,
        usedAt: null,
        expiresAt: { gt: new Date() },
      },
    });

    if (!resetRecord) {
      throw new BadRequestException('Password reset token is invalid or has expired.');
    }

    const passwordHash = await bcrypt.hash(dto.newPassword, 10);

    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { email: resetRecord.email },
        data: { passwordHash },
      }),
      this.prisma.passwordResetToken.update({
        where: { id: resetRecord.id },
        data: { usedAt: new Date() },
      }),
    ]);

    return {
      success: true,
      message: 'Password has been reset successfully. You may now log in with your new password.',
    };
  }

  /**
   * 2FA Step 1: Setup TOTP Secret (Authenticated)
   */
  async setup2FA(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');

    const secret = TotpUtil.generateSecret(20);
    const otpAuthUrl = `otpauth://totp/AssignX:${encodeURIComponent(user.email)}?secret=${secret}&issuer=AssignX`;
    const qrCodeUrl = `https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(otpAuthUrl)}`;

    // Save secret temporarily until enabled
    await this.prisma.user.update({
      where: { id: userId },
      data: { twoFactorSecret: secret },
    });

    return {
      secret,
      otpAuthUrl,
      qrCodeUrl,
    };
  }

  /**
   * 2FA Step 2: Enable TOTP with Verification Code (Authenticated)
   */
  async enable2FA(userId: string, dto: TwoFactorEnableDto) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !user.twoFactorSecret) {
      throw new BadRequestException('2FA setup has not been initiated. Call /auth/2fa/setup first.');
    }

    const isValid = TotpUtil.verify(user.twoFactorSecret, dto.code);
    if (!isValid) {
      throw new BadRequestException('Invalid authentication code.');
    }

    // Generate 8 random backup codes
    const backupCodes = Array.from({ length: 8 }, () =>
      crypto.randomBytes(4).toString('hex').toUpperCase(),
    );

    await this.prisma.user.update({
      where: { id: userId },
      data: {
        twoFactorEnabled: true,
        twoFactorBackupCodes: backupCodes,
      },
    });

    return {
      success: true,
      message: 'Two-factor authentication enabled successfully.',
      backupCodes,
    };
  }

  /**
   * 2FA Step 3: Validate code during login.
   * Requires the single-use challenge token issued by login() after a correct password.
   */
  async validate2FA(dto: TwoFactorValidateDto) {
    const invalid = () => new UnauthorizedException('Invalid or expired two-factor challenge.');

    const challenge = await this.prisma.otp.findFirst({
      where: {
        email: dto.email,
        purpose: OtpPurpose.TWO_FACTOR_CHALLENGE,
        codeHash: this.sha256(dto.tempToken),
        consumedAt: null,
        expiresAt: { gt: new Date() },
      },
    });

    if (!challenge || challenge.attempts >= TWO_FACTOR_MAX_ATTEMPTS) {
      throw invalid();
    }

    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
      include: { clientProfile: true, doerProfile: true },
    });

    if (!user || !user.twoFactorEnabled || user.status !== UserStatus.ACTIVE) {
      throw invalid();
    }

    const code = dto.code.trim();
    let isMatch = false;
    let usedBackupCode = false;

    if (user.twoFactorSecret && TotpUtil.verify(user.twoFactorSecret, code)) {
      isMatch = true;
    } else if (user.twoFactorBackupCodes?.includes(code.toUpperCase())) {
      isMatch = true;
      usedBackupCode = true;
    }

    if (!isMatch) {
      await this.prisma.otp.update({
        where: { id: challenge.id },
        data: { attempts: { increment: 1 } },
      });
      throw new UnauthorizedException('Invalid two-factor authentication code or backup code.');
    }

    // Consume the challenge atomically so it can never be replayed.
    const consumed = await this.prisma.otp.updateMany({
      where: { id: challenge.id, consumedAt: null },
      data: { consumedAt: new Date() },
    });
    if (consumed.count !== 1) {
      throw invalid();
    }

    if (usedBackupCode) {
      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          twoFactorBackupCodes: user.twoFactorBackupCodes.filter((c) => c !== code.toUpperCase()),
        },
      });
    }

    const tokens = await this.generateTokens(user, true);

    return {
      message: '2FA authentication successful',
      user: this.sanitizeUser(user),
      ...tokens,
    };
  }

  /**
   * Public check to see if email or phone is already registered on another surface (PRD 18.1 & BR-026)
   */
  async checkIdentity(dto: CheckIdentityDto) {
    if (!dto.email && !dto.phoneE164) {
      throw new BadRequestException('Either email or phone number must be provided.');
    }

    const conditions: Prisma.UserWhereInput[] = [];
    if (dto.email) conditions.push({ email: dto.email });
    if (dto.phoneE164) conditions.push({ phoneE164: dto.phoneE164 });

    const existing = await this.prisma.user.findFirst({
      where: { OR: conditions },
      select: { role: true, email: true, phoneE164: true },
    });

    if (existing) {
      const matchType = existing.email === dto.email ? 'email' : 'phone number';
      return {
        available: false,
        registeredRole: existing.role,
        message: `This ${matchType} is already registered on our platform. Please use a different one or contact support.`,
      };
    }

    return {
      available: true,
      message: 'Identifier is available.',
    };
  }

  /**
   * Refresh access token
   */
  async refreshToken(dto: RefreshTokenDto) {
    const tokenRecord = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: this.sha256(dto.refreshToken) },
      include: { user: true },
    });

    if (!tokenRecord || tokenRecord.isRevoked || tokenRecord.expiresAt < new Date()) {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    if (tokenRecord.user.status !== UserStatus.ACTIVE) {
      throw new UnauthorizedException('User account is not active');
    }

    const accessToken = await this.jwtService.signAsync(
      {
        sub: tokenRecord.user.id,
        email: tokenRecord.user.email,
        role: tokenRecord.user.role,
        fullName: tokenRecord.user.fullName || '',
        sid: tokenRecord.id,
      },
      {
        secret: this.configService.getOrThrow<string>('JWT_SECRET'),
        expiresIn: '1d',
      },
    );

    return { accessToken };
  }

  /**
   * Logout (revoke refresh token)
   */
  async logout(dto: RefreshTokenDto) {
    await this.prisma.refreshToken.updateMany({
      where: { tokenHash: this.sha256(dto.refreshToken) },
      data: { isRevoked: true },
    });

    return { success: true, message: 'Logged out successfully' };
  }

  /**
   * Get current authenticated user profile
   */
  async getMe(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        clientProfile: true,
        doerProfile: true,
      },
    });

    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    return this.sanitizeUser(user);
  }

  // --- Helper Methods ---

  /**
   * Signup without a password: the email must have been verified with a code recently, and the
   * details the signup form collects are required (18+ gate, BR-027).
   */
  private async assertCodeSignupAllowed(dto: RegisterDto) {
    const missing: string[] = [];
    if (!(dto.fullName || dto.name || '').trim()) missing.push('Full name is required');
    if (!dto.phoneE164) missing.push('Phone number is required');
    if (!dto.dateOfBirth) missing.push('Date of birth is required');
    if (missing.length > 0) throw new BadRequestException(missing);

    const verified = await this.prisma.otp.findFirst({
      where: {
        email: dto.email,
        purpose: { in: PUBLIC_OTP_PURPOSES },
        consumedAt: { gt: new Date(Date.now() - EMAIL_VERIFIED_TTL_MS) },
      },
      select: { id: true },
    });
    if (!verified) {
      throw new BadRequestException(
        'Please verify your email with a new code before creating your account.',
      );
    }
  }

  private validateAge(dobString: string, role: Role) {
    const dob = new Date(dobString);
    if (isNaN(dob.getTime())) {
      throw new BadRequestException('Invalid date of birth');
    }

    const today = new Date();
    let age = today.getFullYear() - dob.getFullYear();
    const m = today.getMonth() - dob.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < dob.getDate())) {
      age--;
    }

    if (age < 18) {
      const surfaceName = role === Role.DOER ? 'Dolancer' : 'AssignX';
      throw new BadRequestException(`You must be 18 or over to use ${surfaceName}.`);
    }
  }

  private async checkCrossSurfaceUniqueness(
    email: string,
    phoneE164: string | undefined,
    attemptedRole: Role,
  ) {
    const orConditions: Prisma.UserWhereInput[] = [{ email }];
    if (phoneE164) {
      orConditions.push({ phoneE164 });
    }

    const existing = await this.prisma.user.findFirst({
      where: { OR: orConditions },
    });

    if (existing) {
      if (existing.email === email) {
        if (existing.role !== attemptedRole) {
          throw new BadRequestException(
            'This email is already registered on our expert platform. Please use a different email, or contact support if you think this is a mistake.',
          );
        } else {
          throw new BadRequestException('An account with this email already exists.');
        }
      }

      if (phoneE164 && existing.phoneE164 === phoneE164) {
        throw new BadRequestException(
          'This phone number is already registered on our platform. Please use a different phone number, or contact support if you think this is a mistake.',
        );
      }
    }
  }

  /** SHA-256 hex digest. Used for high-entropy random tokens (refresh / challenge), never passwords. */
  private sha256(value: string): string {
    return crypto.createHash('sha256').update(value).digest('hex');
  }

  public async generateTokens(
    user: { id: string; email: string; role: Role; fullName?: string | null },
    rememberMe = true,
  ) {
    const payload = {
      sub: user.id,
      email: user.email,
      role: user.role,
      fullName: user.fullName || '',
    };

    const secret = this.configService.getOrThrow<string>('JWT_SECRET');

    const refreshToken = crypto.randomBytes(40).toString('hex');
    const days = rememberMe ? 30 : 1;
    const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);

    // Create the session first so the access token can carry its id (sid).
    const session = await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: this.sha256(refreshToken),
        expiresAt,
      },
      select: { id: true },
    });

    const accessToken = await this.jwtService.signAsync(
      { ...payload, sid: session.id },
      {
        secret,
        expiresIn: '1d',
      },
    );

    return {
      accessToken,
      refreshToken,
      tokenType: 'Bearer',
      expiresIn: 86400,
    };
  }

  private sanitizeUser(user: Record<string, any>) {
    const safeUser = { ...user };
    delete safeUser.passwordHash;
    delete safeUser.twoFactorSecret;
    delete safeUser.twoFactorBackupCodes;

    if (!safeUser.name) {
      safeUser.name = safeUser.fullName || `${safeUser.firstName || ''} ${safeUser.lastName || ''}`.trim() || safeUser.email;
    }

    if (safeUser.doerProfile && typeof safeUser.doerProfile === 'object') {
      const safeDoer = { ...safeUser.doerProfile };
      delete safeDoer.payoutDetailsEncrypted;
      delete safeDoer.panHash;
      safeUser.doerProfile = safeDoer;
    }

    return safeUser;
  }
}
