import { OtpPurpose, Role } from '@prisma/client';

/**
 * The only roles a visitor may self-register as (AssignX = CLIENT, Dolancer = DOER).
 * SUPERVISOR, SUPPORT, QQD, ADMIN and FOUNDER are appointed from AdminX (PRD FR-AX-003).
 */
export const PUBLIC_SIGNUP_ROLES: Role[] = [Role.CLIENT, Role.DOER];

/** OTP purposes a caller may request/verify. TWO_FACTOR_CHALLENGE is internal-only. */
export const PUBLIC_OTP_PURPOSES: OtpPurpose[] = [
  OtpPurpose.LOGIN,
  OtpPurpose.REGISTER,
  OtpPurpose.VERIFY_EMAIL,
  OtpPurpose.DOLANCER_SIGNUP,
];

export const TWO_FACTOR_CHALLENGE_TTL_MS = 5 * 60 * 1000;
export const TWO_FACTOR_MAX_ATTEMPTS = 5;

/** How long a verified email may be used to create an account without a password. */
export const EMAIL_VERIFIED_TTL_MS = 30 * 60 * 1000;
