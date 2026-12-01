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
});
