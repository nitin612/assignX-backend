import {
  Injectable,
  NotFoundException,
  UnauthorizedException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../../database/prisma/prisma.service';
import { UpdatePersonalInfoDto } from './dto/update-personal-info.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { UpdateCompanyDto } from './dto/update-company.dto';
import { CreatePaymentMethodDto } from './dto/create-payment-method.dto';
import { UpdateNotificationPreferencesDto } from './dto/update-notification-preferences.dto';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Get authenticated user profile with personal details, company profile, enterprise tier, and account manager
   */
  async getMe(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        clientProfile: true,
        doerProfile: true,
      },
    });

    if (!user) throw new NotFoundException('User not found');

    const safeUser = this.toSafeUser(user);

    return {
      ...safeUser,
      name: user.fullName || `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.email,
      clientTier: 'ENTERPRISE',
      escrowProtection: '100% Safeguarded',
      activeSupervisorsCount: 4,
      accountManager: {
        name: 'Arjun Mehta',
        title: 'Senior Domain Lead',
        email: 'arjun.mehta@assignx.com',
        phone: '+91 98200 12345',
      },
    };
  }

  /**
   * Update personal info
   */
  async updatePersonalInfo(userId: string, dto: UpdatePersonalInfoDto) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');

    const phone = dto.phoneE164 || dto.phone;
    let fullName = dto.fullName;
    if (!fullName && (dto.firstName || dto.lastName)) {
      fullName = `${dto.firstName || user.firstName || ''} ${dto.lastName || user.lastName || ''}`.trim();
    }

    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: {
        firstName: dto.firstName !== undefined ? dto.firstName : user.firstName,
        lastName: dto.lastName !== undefined ? dto.lastName : user.lastName,
        fullName: fullName || user.fullName,
        phoneE164: phone !== undefined ? phone : user.phoneE164,
        designation: dto.designation !== undefined ? dto.designation : user.designation,
        department: dto.department !== undefined ? dto.department : user.department,
        timezone: dto.timezone !== undefined ? dto.timezone : user.timezone,
      },
      include: {
        clientProfile: true,
      },
    });

    return {
      success: true,
      message: 'Personal information updated successfully',
      user: this.toSafeUser(updated),
    };
  }

  /**
   * Allowlist-style removal of credential / internal-only fields from a user entity
   * (including the nested doer profile). Never return a raw Prisma user.
   */
  private toSafeUser<T extends Record<string, any>>(
    user: T,
  ): Omit<T, 'passwordHash' | 'twoFactorSecret' | 'twoFactorBackupCodes'> {
    const safeUser: Record<string, any> = { ...user };
    delete safeUser.passwordHash;
    delete safeUser.twoFactorSecret;
    delete safeUser.twoFactorBackupCodes;

    if (safeUser.doerProfile && typeof safeUser.doerProfile === 'object') {
      const safeDoer = { ...safeUser.doerProfile };
      delete safeDoer.payoutDetailsEncrypted;
      delete safeDoer.panHash;
      safeUser.doerProfile = safeDoer;
    }

    return safeUser as Omit<T, 'passwordHash' | 'twoFactorSecret' | 'twoFactorBackupCodes'>;
  }

  /**
   * Update avatar
   */
  async updateAvatar(userId: string, avatarUrl: string) {
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: { avatarUrl },
      select: { id: true, email: true, avatarUrl: true },
    });

    return {
      success: true,
      message: 'Avatar updated successfully',
      avatarUrl: updated.avatarUrl,
    };
  }

  /**
   * Change password
   */
  async changePassword(userId: string, dto: ChangePasswordDto) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !user.passwordHash) {
      throw new UnauthorizedException('User credentials not found');
    }

    const isMatch = await bcrypt.compare(dto.currentPassword, user.passwordHash);
    if (!isMatch) {
      throw new BadRequestException('Current password does not match.');
    }

    const newHash = await bcrypt.hash(dto.newPassword, 10);
    await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash: newHash },
    });

    return {
      success: true,
      message: 'Password updated successfully.',
    };
  }

  /**
   * Get company info
   */
  async getCompany(userId: string) {
    const profile = await this.prisma.clientProfile.findUnique({
      where: { userId },
    });

    return {
      companyName: profile?.businessName || '',
      gstNumber: profile?.gstin || '',
      registeredAddress: profile?.registeredAddress || '',
      city: profile?.city || '',
      country: profile?.country || 'India',
      website: profile?.website || '',
      currency: profile?.currency || 'INR (₹)',
    };
  }

  /**
   * Update company info
   */
  async updateCompany(userId: string, dto: UpdateCompanyDto) {
    const referralCode = `AX-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

    const profile = await this.prisma.clientProfile.upsert({
      where: { userId },
      create: {
        userId,
        businessName: dto.companyName,
        gstin: dto.gstNumber,
        registeredAddress: dto.registeredAddress,
        city: dto.city,
        country: dto.country || 'India',
        website: dto.website,
        currency: dto.currency || 'INR',
        referralCode,
      },
      update: {
        businessName: dto.companyName !== undefined ? dto.companyName : undefined,
        gstin: dto.gstNumber !== undefined ? dto.gstNumber : undefined,
        registeredAddress: dto.registeredAddress !== undefined ? dto.registeredAddress : undefined,
        city: dto.city !== undefined ? dto.city : undefined,
        country: dto.country !== undefined ? dto.country : undefined,
        website: dto.website !== undefined ? dto.website : undefined,
        currency: dto.currency !== undefined ? dto.currency : undefined,
      },
    });

    return {
      success: true,
      message: 'Company details updated successfully',
      company: {
        companyName: profile.businessName,
        gstNumber: profile.gstin,
        registeredAddress: profile.registeredAddress,
        city: profile.city,
        country: profile.country,
        website: profile.website,
        currency: profile.currency,
      },
    };
  }

  /**
   * Get active sessions
   */
  async getSessions(userId: string) {
    const sessions = await this.prisma.refreshToken.findMany({
      where: { userId, isRevoked: false, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        userAgent: true,
        ipAddress: true,
        createdAt: true,
        expiresAt: true,
      },
    });

    return sessions.map((s, index) => ({
      ...s,
      isCurrent: index === 0,
      device: s.userAgent || 'Chrome on Windows 11',
      location: s.ipAddress || 'Mumbai, India',
    }));
  }

  /**
   * Revoke session
   */
  async revokeSession(userId: string, sessionId: string) {
    const session = await this.prisma.refreshToken.findFirst({
      where: { id: sessionId, userId },
    });

    if (!session) throw new NotFoundException('Session not found');

    await this.prisma.refreshToken.update({
      where: { id: sessionId },
      data: { isRevoked: true },
    });

    return { success: true, message: 'Session revoked successfully' };
  }

  /**
   * Get payment methods
   */
  async getPaymentMethods(userId: string) {
    return this.prisma.paymentMethod.findMany({
      where: { userId },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
    });
  }

  /**
   * Add payment method
   */
  async addPaymentMethod(userId: string, dto: CreatePaymentMethodDto) {
    if (dto.isDefault) {
      await this.prisma.paymentMethod.updateMany({
        where: { userId },
        data: { isDefault: false },
      });
    }

    const count = await this.prisma.paymentMethod.count({ where: { userId } });
    const isFirst = count === 0;

    const paymentMethod = await this.prisma.paymentMethod.create({
      data: {
        userId,
        type: dto.type,
        brand: dto.brand,
        last4: dto.last4,
        expiryMonth: dto.expiryMonth,
        expiryYear: dto.expiryYear,
        bankName: dto.bankName,
        accountMasked: dto.accountMasked,
        isDefault: dto.isDefault ?? isFirst,
      },
    });

    return {
      success: true,
      message: 'Payment method added successfully',
      paymentMethod,
    };
  }

  /**
   * Set default payment method
   */
  async setDefaultPaymentMethod(userId: string, methodId: string) {
    const item = await this.prisma.paymentMethod.findFirst({
      where: { id: methodId, userId },
    });
    if (!item) throw new NotFoundException('Payment method not found');

    await this.prisma.$transaction([
      this.prisma.paymentMethod.updateMany({
        where: { userId },
        data: { isDefault: false },
      }),
      this.prisma.paymentMethod.update({
        where: { id: methodId },
        data: { isDefault: true },
      }),
    ]);

    return { success: true, message: 'Default payment method updated' };
  }

  /**
   * Delete payment method
   */
  async deletePaymentMethod(userId: string, methodId: string) {
    const item = await this.prisma.paymentMethod.findFirst({
      where: { id: methodId, userId },
    });
    if (!item) throw new NotFoundException('Payment method not found');

    await this.prisma.paymentMethod.delete({
      where: { id: methodId },
    });

    return { success: true, message: 'Payment method deleted successfully' };
  }

  /**
   * Get notification preferences
   */
  async getNotificationPreferences(userId: string) {
    const profile = await this.prisma.clientProfile.findUnique({
      where: { userId },
    });

    return {
      milestoneNotify: profile?.milestoneNotify ?? true,
      supervisorMessageNotify: profile?.supervisorMessageNotify ?? true,
      escrowInvoiceNotify: profile?.escrowInvoiceNotify ?? true,
      weeklyDigestNotify: profile?.weeklyDigestNotify ?? false,
      notifyEmail: profile?.notifyEmail ?? true,
      notifyPush: profile?.notifyPush ?? false,
      whatsappOptIn: profile?.whatsappOptIn ?? true,
    };
  }

  /**
   * Update notification preferences
   */
  async updateNotificationPreferences(
    userId: string,
    dto: UpdateNotificationPreferencesDto,
  ) {
    const referralCode = `AX-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

    const profile = await this.prisma.clientProfile.upsert({
      where: { userId },
      create: {
        userId,
        referralCode,
        ...dto,
      },
      update: {
        ...dto,
      },
    });

    return {
      success: true,
      message: 'Notification preferences updated successfully',
      preferences: {
        milestoneNotify: profile.milestoneNotify,
        supervisorMessageNotify: profile.supervisorMessageNotify,
        escrowInvoiceNotify: profile.escrowInvoiceNotify,
        weeklyDigestNotify: profile.weeklyDigestNotify,
        notifyEmail: profile.notifyEmail,
        notifyPush: profile.notifyPush,
        whatsappOptIn: profile.whatsappOptIn,
      },
    };
  }
}

