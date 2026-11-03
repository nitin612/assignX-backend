import { Test, TestingModule } from '@nestjs/testing';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { Role } from '@prisma/client';
import { JwtAuthGuard } from './guards/jwt-auth.guard';

describe('AuthController', () => {
  let controller: AuthController;
  let authService: any;

  beforeEach(async () => {
    authService = {
      register: jest.fn(),
      login: jest.fn(),
      requestCode: jest.fn(),
      verifyCode: jest.fn(),
      checkIdentity: jest.fn(),
      refreshToken: jest.fn(),
      logout: jest.fn(),
      getMe: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [{ provide: AuthService, useValue: authService }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<AuthController>(AuthController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('should delegate register call to authService', async () => {
    const dto = {
      email: 'client@example.com',
      phoneE164: '+919876543210',
      fullName: 'Test Client',
      dateOfBirth: '2000-01-01',
      password: 'Password123!',
      role: Role.CLIENT,
    };
    authService.register.mockResolvedValue({ message: 'Registration successful' });

    const result = await controller.register(dto);
    expect(authService.register).toHaveBeenCalledWith(dto);
    expect(result.message).toBe('Registration successful');
  });

  it('should delegate login call to authService', async () => {
    const dto = { email: 'client@example.com', password: 'Password123!' };
    authService.login.mockResolvedValue({ message: 'Login successful' });

    const result = await controller.login(dto);
    expect(authService.login).toHaveBeenCalledWith(dto);
    expect(result.message).toBe('Login successful');
  });

  it('should delegate requestCode call to authService', async () => {
    const dto = { email: 'client@example.com' };
    authService.requestCode.mockResolvedValue({ success: true });

    const result = await controller.requestCode(dto);
    expect(authService.requestCode).toHaveBeenCalledWith(dto);
    expect(result.success).toBe(true);
  });

  it('should delegate verifyCode call to authService', async () => {
    const dto = { email: 'client@example.com', code: '123456' };
    authService.verifyCode.mockResolvedValue({ verified: true });

    const result = await controller.verifyCode(dto);
    expect(authService.verifyCode).toHaveBeenCalledWith(dto);
    expect(result.verified).toBe(true);
  });

  it('should delegate checkIdentity call to authService', async () => {
    const dto = { email: 'client@example.com' };
    authService.checkIdentity.mockResolvedValue({ available: true });

    const result = await controller.checkIdentity(dto);
    expect(authService.checkIdentity).toHaveBeenCalledWith(dto);
    expect(result.available).toBe(true);
  });

  it('should delegate getMe call to authService', async () => {
    const user = { sub: 'user-1', email: 'test@example.com', role: Role.CLIENT, fullName: 'Test' };
    authService.getMe.mockResolvedValue({ id: 'user-1', email: 'test@example.com' });

    const result = await controller.getMe(user);
    expect(authService.getMe).toHaveBeenCalledWith('user-1');
    expect(result.id).toBe('user-1');
  });
});
