import { Reflector } from '@nestjs/core';
import { Role } from '@prisma/client';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { UsersController } from './users.controller';

describe('UsersController permissions (W6)', () => {
  const reflector = new Reflector();
  const guard = new RolesGuard(reflector);
  const proto = UsersController.prototype as any;

  const contextFor = (handler: string, role: Role): any => ({
    getHandler: () => proto[handler],
    getClass: () => UsersController,
    switchToHttp: () => ({ getRequest: () => ({ user: { role } }) }),
  });

  const clientOnly = [
    'getCompany',
    'updateCompany',
    'getNotificationPreferences',
    'updateNotificationPreferences',
  ];
  const everyone = [
    'getMe',
    'updatePersonalInfo',
    'updateAvatar',
    'changePassword',
    'getSessions',
    'revokeSession',
  ];

  it.each(clientOnly)('%s is limited to clients', (handler) => {
    expect(reflector.get(ROLES_KEY, proto[handler])).toEqual([Role.CLIENT]);
    expect(guard.canActivate(contextFor(handler, Role.CLIENT))).toBe(true);
    expect(() => guard.canActivate(contextFor(handler, Role.DOER))).toThrow('Access denied');
  });

  it.each(everyone)('%s is open to every role', (handler) => {
    for (const role of Object.values(Role)) {
      expect(guard.canActivate(contextFor(handler, role))).toBe(true);
    }
  });

  it('runs the roles check on this controller', () => {
    const guards = Reflect.getMetadata('__guards__', UsersController) ?? [];
    expect(guards).toContain(RolesGuard);
  });
});
