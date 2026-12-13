import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdatePersonalInfoDto } from './update-personal-info.dto';
import { UpdateCompanyDto } from './update-company.dto';
import { UpdateAvatarDto } from './update-avatar.dto';

async function errorsFor<T extends object>(cls: new () => T, body: object) {
  const instance = plainToInstance(cls, body);
  const errors = await validate(instance, { whitelist: true, forbidNonWhitelisted: true });
  return { instance, fields: errors.map((e) => e.property) };
}

describe('Users DTO format checks (W8)', () => {
  describe('personal info', () => {
    it.each(['abc', '9820055112', '+0123456789', '+91 98200'])(
      'rejects phone %p that is not an international number',
      async (phone) => {
        expect((await errorsFor(UpdatePersonalInfoDto, { phone })).fields).toContain('phone');
        expect((await errorsFor(UpdatePersonalInfoDto, { phoneE164: phone })).fields).toContain(
          'phoneE164',
        );
      },
    );

    it('accepts a spaced phone and stores it without spaces or dashes', async () => {
      const { instance, fields } = await errorsFor(UpdatePersonalInfoDto, {
        phone: '+91 98200-55112',
      });
      expect(fields).toEqual([]);
      expect(instance.phone).toBe('+919820055112');
    });

    it.each(['Asia/Kolkata', 'Asia/Kolkata (IST +5:30)', 'Europe/London'])(
      'accepts time zone %p',
      async (timezone) => {
        expect((await errorsFor(UpdatePersonalInfoDto, { timezone })).fields).toEqual([]);
      },
    );

    it.each(['Mars/Olympus', 'IST', ''])('rejects time zone %p', async (timezone) => {
      expect((await errorsFor(UpdatePersonalInfoDto, { timezone })).fields).toContain('timezone');
    });

    it('rejects names longer than 100 characters', async () => {
      const long = 'a'.repeat(101);
      const { fields } = await errorsFor(UpdatePersonalInfoDto, {
        firstName: long,
        lastName: long,
        fullName: long,
        designation: long,
        department: long,
      });
      expect(fields.sort()).toEqual(
        ['department', 'designation', 'firstName', 'fullName', 'lastName'].sort(),
      );
    });
  });

  describe('company', () => {
    it('accepts a valid GSTIN in any letter case and stores it upper-case', async () => {
      const { instance, fields } = await errorsFor(UpdateCompanyDto, {
        gstNumber: '27aabca1234f1z8',
      });
      expect(fields).toEqual([]);
      expect(instance.gstNumber).toBe('27AABCA1234F1Z8');
    });

    it.each(['hello', '27AABCA1234F1Z', '27AABCA1234F1X8'])(
      'rejects GSTIN %p',
      async (gstNumber) => {
        expect((await errorsFor(UpdateCompanyDto, { gstNumber })).fields).toContain('gstNumber');
      },
    );

    it.each(['https://apexgroup.com', 'apexgroup.com'])('accepts website %p', async (website) => {
      expect((await errorsFor(UpdateCompanyDto, { website })).fields).toEqual([]);
    });

    it.each(['not a site', 'javascript:alert(1)', 'ftp://apexgroup.com'])(
      'rejects website %p',
      async (website) => {
        expect((await errorsFor(UpdateCompanyDto, { website })).fields).toContain('website');
      },
    );

    it('rejects an address longer than 500 characters', async () => {
      const { fields } = await errorsFor(UpdateCompanyDto, {
        registeredAddress: 'a'.repeat(501),
      });
      expect(fields).toContain('registeredAddress');
    });
  });

  describe('avatar', () => {
    it.each(['ftp://cdn.example.com/a.png', 'cdn.example.com/a.png'])(
      'rejects avatar %p that is not a full http(s) address',
      async (avatarUrl) => {
        expect((await errorsFor(UpdateAvatarDto, { avatarUrl })).fields).toContain('avatarUrl');
      },
    );

    it('accepts an https avatar address', async () => {
      const { fields } = await errorsFor(UpdateAvatarDto, {
        avatarUrl: 'https://cdn.example.com/a.png',
      });
      expect(fields).toEqual([]);
    });
  });
});
