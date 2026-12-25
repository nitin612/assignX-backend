import { Test, TestingModule } from '@nestjs/testing';
import { WorkController } from './work.controller';
import { WorkService } from './work.service';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../database/prisma/prisma.service';

describe('WorkController', () => {
  let controller: WorkController;
  let workService: any;

  const mockUserPayload = {
    sub: 'user-123',
    email: 'client@example.com',
    role: 'CLIENT',
    fullName: 'Test Client',
  };

  beforeEach(async () => {
    workService = {
      getTemplates: jest.fn().mockReturnValue([
        {
          icon: '🍽️',
          title: 'Restaurant Website & Table Booking',
          category: 'Website Development',
          prompt: 'I need a modern website...',
          details: 'Details...',
          budget: 65000,
        },
      ]),
      getCategories: jest.fn().mockResolvedValue([
        {
          category: 'Website Development',
          supervisor: { name: 'Arjun Mehta' },
        },
      ]),
      createWorkRequest: jest.fn().mockResolvedValue({ id: 'proj-123', status: 'UNDER_REVIEW' }),
      quickCreate: jest.fn().mockResolvedValue({
        project: { id: 'proj-123' },
        auth: { accessToken: 'token' },
      }),
      getWorkRequest: jest.fn().mockResolvedValue({ id: 'proj-123' }),
      getDrafts: jest.fn().mockResolvedValue([{ id: 'proj-draft' }]),
      updateDraft: jest.fn().mockResolvedValue({ id: 'proj-draft', title: 'Updated' }),
      deleteDraft: jest.fn().mockResolvedValue({ success: true }),
      handleFileUpload: jest.fn().mockResolvedValue({ fileName: 'file.pdf', fileUrl: '/uploads/projects/file.pdf' }),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [WorkController],
      providers: [
        { provide: WorkService, useValue: workService },
        {
          provide: JwtService,
          useValue: {
            verifyAsync: jest.fn(),
          },
        },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn().mockReturnValue('super-secret-assignx-jwt-key-2026'),
          },
        },
        {
          provide: PrismaService,
          useValue: {
            user: { findUnique: jest.fn() },
          },
        },
      ],
    }).compile();

    controller = module.get<WorkController>(WorkController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('should return templates', () => {
    const res = controller.getTemplates();
    expect(res).toHaveLength(1);
    expect(workService.getTemplates).toHaveBeenCalled();
  });

  it('should return categories with supervisors', async () => {
    const res = await controller.getCategories();
    expect(res).toHaveLength(1);
    expect(workService.getCategories).toHaveBeenCalled();
  });

  it('should create work request', async () => {
    const dto = {
      outcomeDescription: 'Build app',
      category: 'Website Development',
    };
    const res = await controller.createWorkRequest(mockUserPayload, dto);
    expect(res).toBeDefined();
    expect(workService.createWorkRequest).toHaveBeenCalledWith('user-123', dto);
  });

  it('should quick create work request', async () => {
    const dto = {
      outcomeDescription: 'Fast MVP',
      category: 'Website Development',
    };
    const req = { headers: {} } as any;
    const res = await controller.quickCreate(req, dto);
    expect(res.project).toBeDefined();
    expect(workService.quickCreate).toHaveBeenCalledWith(dto, undefined);
  });

  it('treats a token from a signed-out session as a guest on quick create (W3)', async () => {
    const jwt = (controller as any).jwtService;
    const prisma = (controller as any).prisma;
    jwt.verifyAsync.mockResolvedValue({ sub: 'user-123', sid: 'sess-1', role: 'CLIENT' });
    prisma.refreshToken = {
      findUnique: jest.fn().mockResolvedValue({
        userId: 'user-123',
        isRevoked: true,
        expiresAt: new Date(Date.now() + 60_000),
      }),
    };
    const dto = { outcomeDescription: 'Fast MVP', category: 'Website Development' };
    const req = { headers: { authorization: 'Bearer t' } } as any;

    await controller.quickCreate(req, dto);

    expect(workService.quickCreate).toHaveBeenCalledWith(dto, undefined);
  });

  it('should get drafts', async () => {
    const res = await controller.getDrafts(mockUserPayload);
    expect(res).toHaveLength(1);
    expect(workService.getDrafts).toHaveBeenCalledWith('user-123');
  });

  it('should get work request details', async () => {
    const res = await controller.getWorkRequest(mockUserPayload, 'proj-123');
    expect(res.id).toBe('proj-123');
    expect(workService.getWorkRequest).toHaveBeenCalledWith('user-123', 'proj-123');
  });

  it('should update draft', async () => {
    const dto = { title: 'Updated' };
    const res = await controller.updateDraft(mockUserPayload, 'proj-draft', dto);
    expect(res.title).toBe('Updated');
    expect(workService.updateDraft).toHaveBeenCalledWith('user-123', 'proj-draft', dto);
  });

  it('should delete draft', async () => {
    const res = await controller.deleteDraft(mockUserPayload, 'proj-draft');
    expect(res.success).toBe(true);
    expect(workService.deleteDraft).toHaveBeenCalledWith('user-123', 'proj-draft');
  });

  it('should upload attachment', async () => {
    const file = { originalname: 'file.pdf' };
    const res = await controller.uploadAttachment(file);
    expect(res.fileName).toBe('file.pdf');
    expect(workService.handleFileUpload).toHaveBeenCalledWith(file);
  });
});

