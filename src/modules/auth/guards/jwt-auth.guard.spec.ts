import { JwtAuthGuard } from './jwt-auth.guard';
import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { UserStatus, Role } from '@prisma/client';

describe('JwtAuthGuard', () => {
  let guard: JwtAuthGuard;
  let jwtService: any;
  let reflector: any;
  let configService: any;
  let prisma: any;

  beforeEach(() => {
    jwtService = {
      verifyAsync: jest.fn(),
    };
    reflector = {
      getAllAndOverride: jest.fn(),
    };
    configService = {
      getOrThrow: jest.fn().mockReturnValue('test-secret'),
    };
    prisma = {
      user: {
        findUnique: jest.fn(),
      },
      refreshToken: {
        findUnique: jest.fn(),
      },
    };

    guard = new JwtAuthGuard(jwtService, reflector, configService, prisma);
  });

  const createMockContext = (authHeader?: string): ExecutionContext => {
    return {
      getHandler: jest.fn(),
      getClass: jest.fn(),
      switchToHttp: jest.fn().mockReturnValue({
        getRequest: jest.fn().mockReturnValue({
          headers: authHeader ? { authorization: authHeader } : {},
        }),
      }),
    } as any;
  };

  it('should allow public routes without token', async () => {
    reflector.getAllAndOverride.mockReturnValue(true);
    const context = createMockContext();
    const result = await guard.canActivate(context);
    expect(result).toBe(true);
  });

  it('should throw UnauthorizedException if header is missing', async () => {
    reflector.getAllAndOverride.mockReturnValue(false);
    const context = createMockContext();
    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
  });

  it('should allow access and attach user on valid token', async () => {
    reflector.getAllAndOverride.mockReturnValue(false);
    jwtService.verifyAsync.mockResolvedValue({ sub: 'user-1' });
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-1',
      email: 'user@example.com',
      role: Role.CLIENT,
      fullName: 'User One',
      status: UserStatus.ACTIVE,
    });

    const context = createMockContext('Bearer valid-token');
    const result = await guard.canActivate(context);
    expect(result).toBe(true);
  });

  it('refuses an account that is marked deleted, whatever its status (AD-12, work spec 1.8)', async () => {
    reflector.getAllAndOverride.mockReturnValue(false);
    jwtService.verifyAsync.mockResolvedValue({ sub: 'user-1' });
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-1',
      email: 'user@example.com',
      role: Role.CLIENT,
      status: UserStatus.ACTIVE,
      deletedAt: new Date(),
    });

    const context = createMockContext('Bearer valid-token');
    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
  });

  describe('signed-out sessions (W3)', () => {
    const activeUser = {
      id: 'user-1',
      email: 'user@example.com',
      role: Role.CLIENT,
      fullName: 'User One',
      status: UserStatus.ACTIVE,
    };
    const inOneHour = () => new Date(Date.now() + 60 * 60 * 1000);

    beforeEach(() => {
      reflector.getAllAndOverride.mockReturnValue(false);
      prisma.user.findUnique.mockResolvedValue(activeUser);
    });

    it('rejects a token whose session was signed out', async () => {
      jwtService.verifyAsync.mockResolvedValue({ sub: 'user-1', sid: 'sess-1' });
      prisma.refreshToken.findUnique.mockResolvedValue({
        userId: 'user-1',
        isRevoked: true,
        expiresAt: inOneHour(),
      });

      await expect(guard.canActivate(createMockContext('Bearer t'))).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('rejects a token whose session has expired', async () => {
      jwtService.verifyAsync.mockResolvedValue({ sub: 'user-1', sid: 'sess-1' });
      prisma.refreshToken.findUnique.mockResolvedValue({
        userId: 'user-1',
        isRevoked: false,
        expiresAt: new Date(Date.now() - 1000),
      });

      await expect(guard.canActivate(createMockContext('Bearer t'))).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('rejects a token whose session belongs to another user', async () => {
      jwtService.verifyAsync.mockResolvedValue({ sub: 'user-1', sid: 'sess-1' });
      prisma.refreshToken.findUnique.mockResolvedValue({
        userId: 'someone-else',
        isRevoked: false,
        expiresAt: inOneHour(),
      });

      await expect(guard.canActivate(createMockContext('Bearer t'))).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('accepts a token with an active session and exposes the session id', async () => {
      jwtService.verifyAsync.mockResolvedValue({ sub: 'user-1', sid: 'sess-1' });
      prisma.refreshToken.findUnique.mockResolvedValue({
        userId: 'user-1',
        isRevoked: false,
        expiresAt: inOneHour(),
      });
      const request: any = { headers: { authorization: 'Bearer t' } };
      const context: any = {
        getHandler: jest.fn(),
        getClass: jest.fn(),
        switchToHttp: () => ({ getRequest: () => request }),
      };

      await expect(guard.canActivate(context)).resolves.toBe(true);
      expect(request.user.sid).toBe('sess-1');
    });
  });
});
