import { Injectable, BadRequestException, UnauthorizedException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../../database/prisma/prisma.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { RequestCodeDto } from './dto/request-code.dto';
import { VerifyCodeDto } from './dto/verify-code.dto';
import { CheckIdentityDto } from './dto/check-identity.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { Role, UserStatus, OtpPurpose, Prisma } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { randomBytes } from 'crypto';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  /**
   * Register a new user for any role (CLIENT, DOER, SUPERVISOR, QQD, SUPPORT, ADMIN, FOUNDER)
   */
  async register(dto: RegisterDto) {
    // 1. Enforce BR-027: Age must be 18+
    this.validateAge(dto.dateOfBirth, dto.role);

    // 2. Enforce BR-026: Cross-surface identity uniqueness
    await this.checkCrossSurfaceUniqueness(dto.email, dto.phoneE164, dto.role);

    // 3. Hash password
    const passwordHash = await bcrypt.hash(dto.password, 10);

    // 4. Create user and role profile in a transaction
    const user = await this.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const newUser = await tx.user.create({
        data: {
          email: dto.email,
          phoneE164: dto.phoneE164,
          fullName: dto.fullName,
          dateOfBirth: new Date(dto.dateOfBirth),
          passwordHash,
          role: dto.role,
          status: UserStatus.ACTIVE,
        },
      });

      // Role-specific profile initialization
      if (dto.role === Role.CLIENT) {
        const referralCode = `AX-${randomBytes(3).toString('hex').toUpperCase()}`;
        await tx.clientProfile.create({
          data: {
            userId: newUser.id,
            segment: dto.segment,
            businessName: dto.businessName,
            gstin: dto.gstin,
            currency: dto.currency || 'INR',
            acquisitionSource: dto.acquisitionSource,
            referralCode,
          },
        });
      } else if (dto.role === Role.DOER) {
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

    // 5. Generate auth tokens
    const tokens = await this.generateTokens(user);

    return {
      message: 'Registration successful',
      user: this.sanitizeUser(user),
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

    const tokens = await this.generateTokens(user);

    return {
      message: 'Login successful',
      user: this.sanitizeUser(user),
      ...tokens,
    };
  }

  /**
   * Request passwordless OTP code (PRD 18.1: identical response regardless of account existence)
   */
  async requestCode(dto: RequestCodeDto) {
    const purpose = dto.purpose || OtpPurpose.LOGIN;
    const code = Math.floor(100000 + Math.random() * 900000).toString();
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
      const tokens = await this.generateTokens(user);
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
      where: { tokenHash: dto.refreshToken },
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
        fullName: tokenRecord.user.fullName,
      },
      {
        secret: this.configService.get<string>('JWT_SECRET', 'super-secret-assignx-jwt-key-2026'),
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
      where: { tokenHash: dto.refreshToken },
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

  private async checkCrossSurfaceUniqueness(email: string, phoneE164: string, attemptedRole: Role) {
    const existing = await this.prisma.user.findFirst({
      where: {
        OR: [{ email }, { phoneE164 }],
      },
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

      if (existing.phoneE164 === phoneE164) {
        throw new BadRequestException(
          'This phone number is already registered on our platform. Please use a different phone number, or contact support if you think this is a mistake.',
        );
      }
    }
  }

  private async generateTokens(user: { id: string; email: string; role: Role; fullName?: string | null }) {
    const payload = {
      sub: user.id,
      email: user.email,
      role: user.role,
      fullName: user.fullName || '',
    };

    const secret = this.configService.get<string>(
      'JWT_SECRET',
      'super-secret-assignx-jwt-key-2026',
    );

    const accessToken = await this.jwtService.signAsync(payload, {
      secret,
      expiresIn: '1d',
    });

    const refreshToken = randomBytes(40).toString('hex');
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000); // 30 days

    await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: refreshToken,
        expiresAt,
      },
    });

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
    if (safeUser.doerProfile && typeof safeUser.doerProfile === 'object') {
      const safeDoer = { ...safeUser.doerProfile };
      delete safeDoer.payoutDetailsEncrypted;
      safeUser.doerProfile = safeDoer;
    }
    return safeUser;
  }
}
