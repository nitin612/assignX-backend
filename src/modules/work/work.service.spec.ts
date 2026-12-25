import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException, BadRequestException, ForbiddenException } from '@nestjs/common';
import { WorkService } from './work.service';
import { ChatLifecycleService } from '../chat/chat-lifecycle.service';
import { PrismaService } from '../../database/prisma/prisma.service';
import { AuthService } from '../auth/auth.service';
import {
  WorkCategory,
  ProjectStatus,
  BudgetType,
  TimelineType,
  Role,
  UserStatus,
} from '@prisma/client';

describe('WorkService', () => {
  let service: WorkService;
  let prisma: any;
  let authService: any;
  let lifecycle: { onProjectEvent: jest.Mock };

  const mockSupervisor = {
    id: 'sup-1',
    name: 'Arjun Mehta',
    role: 'Principal Technical Lead',
    specialization: 'Full-Stack Web & Performance Architecture',
    categories: [
      WorkCategory.WEBSITE_DEVELOPMENT,
      WorkCategory.DIGITAL_MARKETING,
      WorkCategory.CONTENT_WRITING,
    ],
    rating: 4.96,
    reviewsCount: 42,
    avatarUrl: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb',
    status: 'Available',
    responseTime: 'Typically replies within 20 mins',
  };

  const mockMobileSupervisor = {
    id: 'sup-2',
    name: 'Priya Sharma',
    role: 'Senior Mobile Engineering Lead',
    specialization: 'iOS / React Native & Security Compliance',
    categories: [WorkCategory.MOBILE_APP_DEVELOPMENT],
    rating: 4.98,
    reviewsCount: 38,
    avatarUrl: 'https://images.unsplash.com/photo-1573496359142',
    status: 'Available',
    responseTime: 'Typically replies within 30 mins',
  };

  const mockUser = {
    id: 'user-123',
    email: 'client@example.com',
    fullName: 'Test Client',
    role: Role.CLIENT,
    status: UserStatus.ACTIVE,
  };

  const mockProject = {
    id: 'proj-123',
    projectCode: 'AX-89B1A2',
    clientId: 'user-123',
    supervisorId: 'sup-1',
    title: 'Restaurant Website & Table Booking',
    category: WorkCategory.WEBSITE_DEVELOPMENT,
    outcomeDescription: 'I need a modern website for my restaurant',
    budgetType: BudgetType.RANGE,
    budgetMin: 50000,
    budgetMax: 90000,
    estimatedBudget: 70000,
    paidAmount: 0,
    currency: 'INR (₹)',
    timelineType: TimelineType.DEADLINE,
    status: ProjectStatus.UNDER_REVIEW,
    progress: 5,
    supervisor: mockSupervisor,
    attachments: [],
    phases: [],
    milestones: [],
    activities: [],
  };

  beforeEach(async () => {
    prisma = {
      supervisor: {
        findMany: jest.fn().mockResolvedValue([mockSupervisor, mockMobileSupervisor]),
        findFirst: jest.fn().mockResolvedValue(mockSupervisor),
      },
      user: {
        findUnique: jest.fn().mockResolvedValue(mockUser),
        create: jest.fn(),
      },
      project: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
      },
      projectAttachment: {
        createMany: jest.fn(),
      },
      projectPhase: {
        createMany: jest.fn(),
      },
      milestone: {
        create: jest.fn(),
      },
      projectActivity: {
        create: jest.fn(),
      },
      notification: {
        create: jest.fn(),
      },
      $transaction: jest.fn().mockImplementation(async (callback) => {
        return await callback(prisma);
      }),
    };

    authService = {
      generateTokens: jest.fn().mockResolvedValue({
        accessToken: 'mock-access-token',
        refreshToken: 'mock-refresh-token',
      }),
    };

    lifecycle = { onProjectEvent: jest.fn().mockResolvedValue(undefined) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WorkService,
        { provide: PrismaService, useValue: prisma },
        { provide: AuthService, useValue: authService },
        { provide: ChatLifecycleService, useValue: lifecycle },
      ],
    }).compile();

    service = module.get<WorkService>(WorkService);
  });

  describe('getTemplates', () => {
    it('should return 5 inspiration templates', () => {
      const templates = service.getTemplates();
      expect(templates).toHaveLength(5);
      expect(templates[0].title).toBe('Restaurant Website & Table Booking');
      expect(templates[0].category).toBe('Website Development');
      expect(templates[1].title).toContain('Fintech Mobile App');
    });
  });

  describe('getCategories', () => {
    it('should return 9 categories with assigned supervisor previews', async () => {
      const categories = await service.getCategories();
      expect(categories).toHaveLength(9);
      const webCategory = categories.find((c) => c.category === 'Website Development');
      expect(webCategory).toBeDefined();
      expect(webCategory?.supervisor?.name).toBe('Arjun Mehta');

      const mobileCategory = categories.find((c) => c.category === 'Mobile App Development');
      expect(mobileCategory).toBeDefined();
      expect(mobileCategory?.supervisor?.name).toBe('Priya Sharma');
    });
  });

  describe('mapCategoryStringToEnum', () => {
    it('should correctly map friendly strings to WorkCategory enum', () => {
      expect(service.mapCategoryStringToEnum('Website Development')).toBe(
        WorkCategory.WEBSITE_DEVELOPMENT,
      );
      expect(service.mapCategoryStringToEnum('Mobile App Development')).toBe(
        WorkCategory.MOBILE_APP_DEVELOPMENT,
      );
      expect(service.mapCategoryStringToEnum('UI/UX Design')).toBe(
        WorkCategory.UI_UX_DESIGN,
      );
      expect(service.mapCategoryStringToEnum('Video Editing')).toBe(
        WorkCategory.VIDEO_EDITING,
      );
      expect(service.mapCategoryStringToEnum('AI & Automation')).toBe(
        WorkCategory.AI_AUTOMATION,
      );
      expect(service.mapCategoryStringToEnum('Unknown Random')).toBe(
        WorkCategory.OTHER,
      );
    });
  });

  describe('createWorkRequest', () => {
    it('should throw NotFoundException if user does not exist', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      await expect(
        service.createWorkRequest('non-existent', {
          outcomeDescription: 'Build an app',
          category: 'Mobile App Development',
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('should create project with phases, milestone 1, activity, and notification', async () => {
      prisma.user.findUnique.mockResolvedValue(mockUser);
      prisma.project.findUnique.mockResolvedValue(mockProject);
      prisma.project.create.mockResolvedValue(mockProject);

      const result = await service.createWorkRequest('user-123', {
        title: 'Restaurant Website & Table Booking',
        category: 'Website Development',
        outcomeDescription: 'I need a modern website for my restaurant',
        budgetType: 'range',
        budgetMin: 50000,
        budgetMax: 90000,
        deadlineDate: '2026-12-01',
      });

      expect(prisma.$transaction).toHaveBeenCalled();
      expect(prisma.project.create).toHaveBeenCalled();
      expect(prisma.projectPhase.createMany).toHaveBeenCalled();
      expect(prisma.milestone.create).toHaveBeenCalled();
      expect(prisma.projectActivity.create).toHaveBeenCalled();
      expect(prisma.notification.create).toHaveBeenCalled();
      expect(result).toBeDefined();
      // CH-002: the client thread opens with a single "Task submitted" line.
      expect(lifecycle.onProjectEvent).toHaveBeenCalledWith(mockProject.id, 'task_submitted', {
        eventId: `${mockProject.id}:task_submitted`,
      });
    });

    it('should create draft project with DRAFT status when isDraft is true', async () => {
      prisma.user.findUnique.mockResolvedValue(mockUser);
      const draftProject = { ...mockProject, status: ProjectStatus.DRAFT, progress: 0 };
      prisma.project.create.mockResolvedValue(draftProject);
      prisma.project.findUnique.mockResolvedValue(draftProject);

      const result = await service.createWorkRequest('user-123', {
        outcomeDescription: 'Draft project idea',
        category: 'UI/UX Design',
        isDraft: true,
      });

      expect(prisma.project.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: ProjectStatus.DRAFT,
            progress: 0,
          }),
        }),
      );
      expect(result?.status).toBe(ProjectStatus.DRAFT);
      expect(lifecycle.onProjectEvent).not.toHaveBeenCalled();
    });
  });

  describe('quickCreate', () => {
    it('should throw BadRequestException if guest details are missing and user is not authenticated', async () => {
      await expect(
        service.quickCreate({
          outcomeDescription: 'Build an app',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should register guest user, issue tokens, and create project', async () => {
      prisma.user.findUnique
        .mockResolvedValueOnce(null) // Check existing email
        .mockResolvedValueOnce(mockUser); // createWorkRequest check

      const createdUser = {
        id: 'new-user-1',
        email: 'newguest@example.com',
        fullName: 'New Guest',
        role: Role.CLIENT,
      };
      prisma.user.create.mockResolvedValue(createdUser);
      prisma.project.create.mockResolvedValue({ ...mockProject, clientId: 'new-user-1' });
      prisma.project.findUnique.mockResolvedValue({ ...mockProject, clientId: 'new-user-1' });

      const result = await service.quickCreate({
        outcomeDescription: 'Need a fast SaaS MVP',
        category: 'Website Development',
        guestAuth: {
          email: 'newguest@example.com',
          password: 'Password123!',
          fullName: 'New Guest',
          companyName: 'Acme Corp',
        },
      });

      expect(prisma.user.create).toHaveBeenCalled();
      expect(authService.generateTokens).toHaveBeenCalled();
      expect(result.auth).toBeDefined();
      expect(result.auth?.accessToken).toBe('mock-access-token');
      expect(result.project).toBeDefined();
    });
  });

  describe('getWorkRequest', () => {
    it('should throw NotFoundException if project not found', async () => {
      prisma.user.findUnique.mockResolvedValue(mockUser);
      prisma.project.findFirst.mockResolvedValue(null);

      await expect(service.getWorkRequest('user-123', 'invalid-id')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should throw ForbiddenException if user is not client owner and not staff', async () => {
      prisma.user.findUnique.mockResolvedValue({
        id: 'other-user',
        role: Role.CLIENT,
      });
      prisma.project.findFirst.mockResolvedValue(mockProject);

      await expect(service.getWorkRequest('other-user', 'proj-123')).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('should return project if requesting user is the client owner', async () => {
      prisma.user.findUnique.mockResolvedValue(mockUser);
      prisma.project.findFirst.mockResolvedValue(mockProject);

      const project = await service.getWorkRequest('user-123', 'proj-123');
      expect(project).toBeDefined();
      expect(project.id).toBe('proj-123');
    });

    it('should return project if requesting user is SUPERVISOR staff', async () => {
      prisma.user.findUnique.mockResolvedValue({
        id: 'supervisor-staff',
        role: Role.SUPERVISOR,
      });
      prisma.project.findFirst.mockResolvedValue(mockProject);

      const project = await service.getWorkRequest('supervisor-staff', 'proj-123');
      expect(project).toBeDefined();
    });
  });

  describe('getDrafts', () => {
    it('should return drafts for current user', async () => {
      prisma.project.findMany.mockResolvedValue([mockProject]);
      const drafts = await service.getDrafts('user-123');
      expect(drafts).toHaveLength(1);
      expect(prisma.project.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { clientId: 'user-123', status: ProjectStatus.DRAFT },
        }),
      );
    });
  });

  describe('updateDraft', () => {
    it('should throw BadRequestException if project is not DRAFT status', async () => {
      prisma.project.findUnique.mockResolvedValue({
        ...mockProject,
        status: ProjectStatus.UNDER_REVIEW,
      });

      await expect(
        service.updateDraft('user-123', 'proj-123', { title: 'Updated Title' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should update draft and transition to UNDER_REVIEW when submit is true', async () => {
      prisma.project.findUnique.mockResolvedValue({
        ...mockProject,
        status: ProjectStatus.DRAFT,
      });
      prisma.project.update.mockResolvedValue({
        ...mockProject,
        status: ProjectStatus.UNDER_REVIEW,
      });

      const updated = await service.updateDraft('user-123', 'proj-123', {
        title: 'Final Submitted Title',
        submit: true,
      });

      expect(prisma.project.update).toHaveBeenCalled();
      expect(prisma.projectActivity.create).toHaveBeenCalled();
      expect(prisma.notification.create).toHaveBeenCalled();
      expect(updated.status).toBe(ProjectStatus.UNDER_REVIEW);
      expect(lifecycle.onProjectEvent).toHaveBeenCalledWith('proj-123', 'task_submitted', {
        eventId: 'proj-123:task_submitted',
      });
    });
  });

  describe('deleteDraft', () => {
    it('should throw BadRequestException if trying to delete a non-draft project', async () => {
      prisma.project.findUnique.mockResolvedValue({
        ...mockProject,
        status: ProjectStatus.UNDER_REVIEW,
      });

      await expect(service.deleteDraft('user-123', 'proj-123')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should successfully delete draft', async () => {
      prisma.project.findUnique.mockResolvedValue({
        ...mockProject,
        status: ProjectStatus.DRAFT,
      });
      prisma.project.delete.mockResolvedValue(mockProject);

      const res = await service.deleteDraft('user-123', 'proj-123');
      expect(res.success).toBe(true);
      expect(prisma.project.delete).toHaveBeenCalledWith({ where: { id: 'proj-123' } });
    });
  });

  describe('handleFileUpload', () => {
    it('should throw BadRequestException if file is missing', async () => {
      await expect(service.handleFileUpload(null)).rejects.toThrow(BadRequestException);
    });

    it('should process file and return metadata', async () => {
      const mockFile = {
        originalname: 'design-brief.pdf',
        mimetype: 'application/pdf',
        size: 1024,
        buffer: Buffer.from('mock file content'),
      };

      const result = await service.handleFileUpload(mockFile);
      expect(result.fileName).toBe('design-brief.pdf');
      expect(result.fileType).toBe('application/pdf');
      expect(result.fileUrl).toContain('/uploads/projects/');
      expect(result.fileSize).toBe(1024);
    });
  });
});
