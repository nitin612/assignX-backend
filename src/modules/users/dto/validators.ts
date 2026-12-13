import { Transform } from 'class-transformer';
import { registerDecorator, ValidationOptions } from 'class-validator';

/** International phone number: "+", country code, 8 to 15 digits in total. */
export const E164_PHONE = /^\+[1-9]\d{7,14}$/;

/** Indian GSTIN: state code, PAN, entity number, "Z", check character. */
export const GSTIN = /^[0-3][0-9][A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/** Removes spaces, dashes, dots and brackets so "+91 98200-55112" becomes "+919820055112". */
export const NormalizePhone = () =>
  Transform(({ value }) => (typeof value === 'string' ? value.replace(/[\s\-().]/g, '') : value));

export const ToUpperCase = () =>
  Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value));

function isIanaTimeZone(zone: string): boolean {
  if (zone === 'UTC') return true;
  if (!/^[A-Za-z]+\/[A-Za-z0-9_+\-/]+$/.test(zone)) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/**
 * A time zone whose first word is an IANA zone name, e.g. "Asia/Kolkata" or the
 * display form the app already stores, "Asia/Kolkata (IST +5:30)".
 */
export function IsTimeZoneLabel(options?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'isTimeZoneLabel',
      target: object.constructor,
      propertyName,
      options: {
        message: `${propertyName} must start with a valid time zone, e.g. Asia/Kolkata`,
        ...options,
      },
      validator: {
        validate: (value: unknown) =>
          typeof value === 'string' && isIanaTimeZone(value.trim().split(/\s+/)[0] ?? ''),
      },
    });
}
