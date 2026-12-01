import { redactSensitive } from './redact.util';

describe('redactSensitive', () => {
  it('masks bearer tokens', () => {
    expect(redactSensitive('auth: Bearer abc.def.ghi')).toBe('auth: Bearer [REDACTED]');
  });

  it('masks Razorpay key ids', () => {
    expect(redactSensitive('key rzp_live_AbC123')).toBe('key rzp_live_[REDACTED]');
  });

  it('masks database passwords in connection strings', () => {
    expect(redactSensitive('postgresql://user:hunter2@host:5432/db')).toBe(
      'postgresql://user:[REDACTED]@host:5432/db',
    );
  });

  it('masks long hex values such as signatures', () => {
    expect(redactSensitive(`sig ${'a'.repeat(64)}`)).toBe('sig [REDACTED_HEX]');
  });

  it('masks key/value secrets', () => {
    expect(redactSensitive('{"password":"hunter2","name":"x"}')).toBe(
      '{"password":[REDACTED],"name":"x"}',
    );
    expect(redactSensitive('JWT_SECRET=abc123')).toContain('[REDACTED]');
  });

  it('leaves harmless text untouched', () => {
    expect(redactSensitive('Payment not found')).toBe('Payment not found');
  });
});
