import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import {
  PrismaClient,
  WorkCategory,
  ProjectStatus,
  BudgetType,
  TimelineType,
  Role,
  UserStatus,
} from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import * as path from 'path';
import * as fs from 'fs';
import { v4 as uuidv4 } from 'uuid';
import { PrismaService } from '../../database/prisma/prisma.service';
import { AuthService } from '../auth/auth.service';
import { CreateWorkRequestDto } from './dto/create-work-request.dto';
import { QuickCreateWorkDto } from './dto/quick-create-work.dto';
import { UpdateDraftDto } from './dto/update-draft.dto';
import { JwtPayload } from '../auth/decorators/current-user.decorator';
import { ChatLifecycleService } from '../chat/chat-lifecycle.service';
import { chosenDayDeadline, resolveTimeZone } from '../task-drafts/task-deadline';

export interface PromptTemplate {
  icon: string;
  title: string;
  category: string;
  prompt: string;
  details: string;
  budget: number;
}

export interface CategoryCard {
  category: string;
  enumValue: WorkCategory;
  icon: string;
  color: string;
  bgColor: string;
  description: string;
  supervisor: {
    id: string;
    name: string;
    role: string;
    specialization: string;
    rating: number;
    reviewsCount: number;
    avatarUrl: string | null;
    status: string;
    responseTime: string;
  } | null;
}

@Injectable()
export class WorkService {
  private readonly logger = new Logger(WorkService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly authService: AuthService,
    private readonly chatLifecycle: ChatLifecycleService,
  ) {}

  /**
   * Returns prompt inspiration templates for Step 1
   */
  getTemplates(): PromptTemplate[] {
    return [
      {
        icon: '🍽️',
        title: 'Restaurant Website & Table Booking',
        category: 'Website Development',
        prompt:
          'I need a modern, responsive website for my fine dining restaurant where customers can view our seasonal chef menu, reserve tables online with real-time confirmation, and browse private events with 3D interior photos.',
        details:
          'Customer reservation flow (SevenRooms/custom), mobile-friendly menu filtering, SEO, and contact booking engine.',
        budget: 65000,
      },
      {
        icon: '📱',
        title: 'Fintech Mobile App (iOS & Android)',
        category: 'Mobile App Development',
        prompt:
          'I need a secure iOS and Android mobile app for peer-to-peer payments with biometric authentication, instant bank transfers, spending analytics charts, and KYC verification.',
        details:
          'Native React Native build, bank API webhook integrations, biometric login, and dark mode financial dashboard.',
        budget: 120000,
      },
      {
        icon: '🎬',
        title: 'High-Impact Brand Video & 3D Motion',
        category: 'Video Editing',
        prompt:
          'I need 4K commercial video editing, 3D motion graphics, sound design, and vertical reels for a flagship product launch across Instagram, TikTok, and YouTube.',
        details:
          'Color grading in DaVinci Resolve, After Effects 3D motion typography, sound mastering, and aspect-ratio cuts.',
        budget: 45000,
      },
      {
        icon: '🤖',
        title: 'Custom AI Agent & Workflow Automation',
        category: 'AI & Automation',
        prompt:
          'I need an autonomous AI customer support agent integrated with OpenAI GPT-4o, Zendesk, and PostgreSQL database with vector search RAG pipeline.',
        details:
          'LangChain/LlamaIndex backend, Pinecone vector store, real-time fallback to human supervisor, and analytics dashboard.',
        budget: 85000,
      },
      {
        icon: '🎨',
        title: 'B2B SaaS Design System in Figma',
        category: 'UI/UX Design',
        prompt:
          'I need a complete enterprise design system and UI/UX prototype in Figma for a B2B analytics platform, including 35+ responsive dashboard screens, interactive states, and design tokens.',
        details:
          'Atomic component library, Auto-layout tokens, light/dark mode variants, and clickable prototype for developer handoff.',
        budget: 80000,
      },
    ];
  }

  /**
   * Returns categories configured with theme data and assigned supervisor preview
   */
  async getCategories(): Promise<CategoryCard[]> {
    const supervisors = await this.prisma.supervisor.findMany();

    const categoryDefinitions: Array<{
      category: string;
      enumValue: WorkCategory;
      icon: string;
      color: string;
      bgColor: string;
      description: string;
    }> = [
      {
        category: 'Website Development',
        enumValue: WorkCategory.WEBSITE_DEVELOPMENT,
        icon: 'Globe',
        color: '#6366F1',
        bgColor: '#EEF2FF',
        description: 'Web applications, responsive company sites, e-commerce, and high-converting portals.',
      },
      {
        category: 'Mobile App Development',
        enumValue: WorkCategory.MOBILE_APP_DEVELOPMENT,
        icon: 'Smartphone',
        color: '#3B82F6',
        bgColor: '#EFF6FF',
        description: 'Native iOS & Android apps, React Native systems, and App Store releases.',
      },
      {
        category: 'UI/UX Design',
        enumValue: WorkCategory.UI_UX_DESIGN,
        icon: 'Layout',
        color: '#8B7CF8',
        bgColor: '#F5F3FF',
        description: 'Figma interactive prototypes, design systems, wireframes, and UX research.',
      },
      {
        category: 'Video Editing',
        enumValue: WorkCategory.VIDEO_EDITING,
        icon: 'Video',
        color: '#F59E0B',
        bgColor: '#FEF3C7',
        description: '4K commercial editing, 3D motion graphics, YouTube series, and viral short-form reels.',
      },
      {
        category: 'AI & Automation',
        enumValue: WorkCategory.AI_AUTOMATION,
        icon: 'Bot',
        color: '#10B981',
        bgColor: '#ECFDF5',
        description: 'Custom AI agents, LLM integrations, RAG knowledge bases, and n8n workflow automations.',
      },
      {
        category: 'Graphic Design',
        enumValue: WorkCategory.GRAPHIC_DESIGN,
        icon: 'Palette',
        color: '#EC4899',
        bgColor: '#FDF2F8',
        description: 'Brand identity, modern logo marks, marketing collateral, and 3D visual assets.',
      },
      {
        category: 'Digital Marketing',
        enumValue: WorkCategory.DIGITAL_MARKETING,
        icon: 'Megaphone',
        color: '#EF4444',
        bgColor: '#FEF2F2',
        description: 'SEO strategy, technical audit, performance ad creatives, and conversion optimization.',
      },
      {
        category: 'Content Writing',
        enumValue: WorkCategory.CONTENT_WRITING,
        icon: 'PenTool',
        color: '#0891B2',
        bgColor: '#ECFEFF',
        description: 'Technical copywriting, product manuals, brand copy, and narrative positioning.',
      },
      {
        category: 'Other',
        enumValue: WorkCategory.OTHER,
        icon: 'Cpu',
        color: '#475569',
        bgColor: '#F1F5F9',
        description: 'DevOps, cloud migration, data engineering, custom APIs, or multi-disciplinary.',
      },
    ];

    return categoryDefinitions.map((cat) => {
      const assigned = this.pickSupervisorForCategory(cat.enumValue, supervisors);
      return {
        ...cat,
        supervisor: assigned
          ? {
              id: assigned.id,
              name: assigned.name,
              role: assigned.role,
              specialization: assigned.specialization,
              rating: Number(assigned.rating),
              reviewsCount: assigned.reviewsCount,
              avatarUrl: assigned.avatarUrl,
              status: assigned.status,
              responseTime: assigned.responseTime,
            }
          : null,
      };
    });
  }

  /**
   * Category mapper helper
   */
  mapCategoryStringToEnum(categoryString?: string): WorkCategory {
    if (!categoryString) return WorkCategory.WEBSITE_DEVELOPMENT;

    const normalized = categoryString.trim().toLowerCase();
    switch (normalized) {
      case 'website development':
      case 'website_development':
      case 'web development':
      case 'web':
        return WorkCategory.WEBSITE_DEVELOPMENT;
      case 'mobile app development':
      case 'mobile_app_development':
      case 'mobile app':
      case 'app':
        return WorkCategory.MOBILE_APP_DEVELOPMENT;
      case 'ui/ux design':
      case 'ui_ux_design':
      case 'ui ux design':
      case 'design':
        return WorkCategory.UI_UX_DESIGN;
      case 'video editing':
      case 'video_editing':
      case 'video':
        return WorkCategory.VIDEO_EDITING;
      case 'ai & automation':
      case 'ai_automation':
      case 'ai':
      case 'automation':
        return WorkCategory.AI_AUTOMATION;
      case 'graphic design':
      case 'graphic_design':
        return WorkCategory.GRAPHIC_DESIGN;
      case 'digital marketing':
      case 'digital_marketing':
      case 'marketing':
        return WorkCategory.DIGITAL_MARKETING;
      case 'content writing':
      case 'content_writing':
      case 'writing':
        return WorkCategory.CONTENT_WRITING;
      case 'other':
      default:
        // Check if exact enum match
        if (Object.values(WorkCategory).includes(categoryString.toUpperCase() as WorkCategory)) {
          return categoryString.toUpperCase() as WorkCategory;
        }
        return WorkCategory.OTHER;
    }
  }

  /**
   * Helper to pick the appropriate domain supervisor
   */
  private pickSupervisorForCategory(
    category: WorkCategory,
    supervisors: any[],
  ): any | null {
    if (!supervisors || supervisors.length === 0) return null;

    // 1. Look for supervisor who has this category listed
    const matched = supervisors.find((s) => s.categories && s.categories.includes(category));
    if (matched) return matched;

    // 2. Fallbacks based on category type
    if (category === WorkCategory.MOBILE_APP_DEVELOPMENT) {
      const priya = supervisors.find((s) => s.name.includes('Priya'));
      if (priya) return priya;
    } else if (category === WorkCategory.UI_UX_DESIGN) {
      const rohan = supervisors.find((s) => s.name.includes('Rohan'));
      if (rohan) return rohan;
    } else if (category === WorkCategory.VIDEO_EDITING || category === WorkCategory.GRAPHIC_DESIGN) {
      const vikram = supervisors.find((s) => s.name.includes('Vikram'));
      if (vikram) return vikram;
    } else if (category === WorkCategory.AI_AUTOMATION || category === WorkCategory.OTHER) {
      const ananya = supervisors.find((s) => s.name.includes('Ananya'));
      if (ananya) return ananya;
    }

    // Default to Arjun Mehta or first
    const arjun = supervisors.find((s) => s.name.includes('Arjun'));
    return arjun || supervisors[0];
  }

  /**
   * Generate a unique 8-character project code like AX-4B9F21
   */
  private async generateUniqueProjectCode(): Promise<string> {
    for (let i = 0; i < 10; i++) {
      const randomHex = Math.random().toString(16).substring(2, 8).toUpperCase();
      const code = `AX-${randomHex}`;
      const existing = await this.prisma.project.findUnique({
        where: { projectCode: code },
      });
      if (!existing) {
        return code;
      }
    }
    return `AX-${Date.now().toString(16).slice(-6).toUpperCase()}`;
  }

  /**
   * Create work request or draft
   */
  async createWorkRequest(
    userId: string,
    dto: CreateWorkRequestDto,
    isQuickCreated = false,
  ) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });
    if (!user) {
      throw new NotFoundException('User not found');
    }

    const categoryEnum = this.mapCategoryStringToEnum(dto.category);
    const allSupervisors = await this.prisma.supervisor.findMany();
    const assignedSupervisor = this.pickSupervisorForCategory(categoryEnum, allSupervisors);

    // Compute estimated budget
    let budgetType: BudgetType = BudgetType.RANGE;
    let estimatedBudget = 75000;
    const bType = (dto.budgetType || 'range').toLowerCase();

    if (bType === 'fixed') {
      budgetType = BudgetType.FIXED;
      estimatedBudget = dto.budgetFixed || 60000;
    } else if (bType === 'range') {
      budgetType = BudgetType.RANGE;
      const min = dto.budgetMin || 40000;
      const max = dto.budgetMax || 80000;
      estimatedBudget = Math.round((min + max) / 2);
    } else if (bType === 'estimate') {
      budgetType = BudgetType.ESTIMATE;
      estimatedBudget = 75000;
    }

    // Timeline mapping
    let timelineType: TimelineType = TimelineType.DEADLINE;
    const tType = (dto.timelineType || 'deadline').toLowerCase();
    if (tType === 'asap') timelineType = TimelineType.ASAP;
    else if (tType === 'flexible') timelineType = TimelineType.FLEXIBLE;

    let deadlineDate: Date | null = null;
    if (dto.deadlineDate) {
      const d = new Date(dto.deadlineDate);
      if (!isNaN(d.getTime())) {
        deadlineDate = d;
      }
    }
    // AD-9: the same deadline rule as the task form: the end of the chosen day in the
    // client's time zone (India time when the browser sends none).
    const clientTimeZone = resolveTimeZone(dto.timeZone);
    const deadlineAt = chosenDayDeadline(dto.deadlineDate, clientTimeZone)?.at ?? null;

    // Title fallback
    const title =
      dto.title?.trim() ||
      dto.outcomeDescription.slice(0, 45).trim() +
        (dto.outcomeDescription.length > 45 ? '...' : '');

    const projectCode = await this.generateUniqueProjectCode();
    const isDraft = dto.isDraft === true;
    const status = isDraft ? ProjectStatus.DRAFT : ProjectStatus.UNDER_REVIEW;

    const created = await this.prisma.$transaction(async (tx) => {
      // 1. Create project
      const project = await tx.project.create({
        data: {
          projectCode,
          clientId: userId,
          supervisorId: assignedSupervisor?.id,
          title,
          category: categoryEnum,
          outcomeDescription: dto.outcomeDescription,
          detailedDescription: dto.detailedDescription,
          requiredFeatures: dto.requiredFeatures || [],
          referenceLinks: dto.referenceLinks || [],
          preferredTech: dto.preferredTech,
          additionalNotes: dto.additionalNotes,
          budgetType,
          budgetMin: dto.budgetMin,
          budgetMax: dto.budgetMax,
          budgetFixed: dto.budgetFixed,
          estimatedBudget,
          paidAmount: 0,
          currency: dto.currency || 'INR (₹)',
          timelineType,
          deadlineDate,
          deadlineAt,
          clientTimeZone,
          deadlineText: dto.deadlineText,
          status,
          progress: isDraft ? 0 : 5,
          currentPhase: 'Phase 1: Architecture & Scope Definition',
          currentMilestone: 'Milestone 1: Discovery & Technical Specification',
          isQuickCreated,
        },
        include: {
          supervisor: true,
          attachments: true,
          phases: true,
          milestones: true,
          activities: true,
        },
      });

      // 2. Create attachments if provided
      if (dto.attachments && dto.attachments.length > 0) {
        await tx.projectAttachment.createMany({
          data: dto.attachments.map((att) => ({
            projectId: project.id,
            fileName: att.fileName,
            fileUrl: att.fileUrl,
            fileType: att.fileType,
            fileSize: att.fileSize,
            uploadedBy: userId,
          })),
        });
      }

      // 3. Create Default Phases
      const defaultPhases = [
        {
          order: 1,
          name: 'Phase 1: Architecture & Scope Definition',
          status: isDraft ? 'Pending' : 'Active',
          tasks: ['Initial scope review', 'Technical architecture draft', 'Client alignment call'],
        },
        {
          order: 2,
          name: 'Phase 2: Design & Prototyping',
          status: 'Pending',
          tasks: ['Interactive Figma prototypes', 'Design token library', 'Client review and sign-off'],
        },
        {
          order: 3,
          name: 'Phase 3: Core Implementation',
          status: 'Pending',
          tasks: ['Database schema & API endpoints', 'Component engineering', 'Milestone previews'],
        },
        {
          order: 4,
          name: 'Phase 4: Quality Assurance & Launch',
          status: 'Pending',
          tasks: ['Automated test suite', 'Security vulnerability audit', 'Production deployment handover'],
        },
      ];

      await tx.projectPhase.createMany({
        data: defaultPhases.map((phase) => ({
          projectId: project.id,
          order: phase.order,
          name: phase.name,
          status: phase.status,
          tasks: phase.tasks,
        })),
      });

      // 4. Create Initial Milestone
      const milestone1Amount = Math.max(Math.round(estimatedBudget * 0.3), 15000);
      const milestoneDueDate = new Date();
      milestoneDueDate.setDate(milestoneDueDate.getDate() + 14);

      await tx.milestone.create({
        data: {
          projectId: project.id,
          order: 1,
          name: 'Milestone 1: Discovery & Technical Specification',
          description:
            'Comprehensive requirement scoping, system architecture planning, and deliverable schedule sign-off.',
          amount: milestone1Amount,
          dueDate: milestoneDueDate,
          status: 'Pending',
          approvalStatus: 'Unsubmitted',
          deliverablesCount: 0,
        },
      });

      // 5. Activity Log
      await tx.projectActivity.create({
        data: {
          projectId: project.id,
          type: 'STATUS_UPDATE',
          title: isDraft ? 'Work Draft Saved' : 'Work Request Submitted',
          description: `Project ${projectCode} created by ${user.fullName || 'Client'}. Assigned to Supervisor ${
            assignedSupervisor?.name || 'Assigned Lead'
          }.`,
          authorName: user.fullName || 'Client',
          authorRole: 'CLIENT',
        },
      });

      // 6. In-App Notification
      await tx.notification.create({
        data: {
          userId,
          category: 'work',
          title: isDraft ? 'Draft Saved' : 'Work Request Received',
          message: isDraft
            ? `Draft for "${title}" has been saved.`
            : `Your work request "${title}" (${projectCode}) has been submitted for review.`,
          projectId: project.id,
          projectTitle: title,
          actionRoute: `/work/${project.id}`,
          isRead: false,
        },
      });

      // Return refreshed project with relations
      return await tx.project.findUnique({
        where: { id: project.id },
        include: {
          supervisor: true,
          attachments: true,
          phases: { orderBy: { order: 'asc' } },
          milestones: { orderBy: { order: 'asc' } },
          activities: { orderBy: { createdAt: 'desc' } },
        },
      });
    });

    if (!isDraft && created) {
      // After commit: the client thread opens with one "Task submitted" line (CH-002).
      await this.chatLifecycle.onProjectEvent(created.id, 'task_submitted', {
        eventId: `${created.id}:task_submitted`,
      });
    }
    return created;
  }

  /**
   * Guest quick-create work endpoint
   */
  async quickCreate(dto: QuickCreateWorkDto, currentUser?: JwtPayload) {
    let activeUserId = currentUser?.sub;
    let authResult: any = null;

    // If not authenticated, register guest user
    if (!activeUserId) {
      if (!dto.guestAuth || !dto.guestAuth.email || !dto.guestAuth.password) {
        throw new BadRequestException(
          'Guest authentication credentials (email and password) are required when not logged in',
        );
      }

      const existingUser = await this.prisma.user.findUnique({
        where: { email: dto.guestAuth.email.toLowerCase() },
      });
      if (existingUser) {
        throw new BadRequestException(
          'An account with this email already exists. Please log in first.',
        );
      }

      const passwordHash = await bcrypt.hash(dto.guestAuth.password, 10);
      const referralCode = `CL-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;

      const nameParts = (dto.guestAuth.fullName || 'Client').trim().split(' ');
      const firstName = nameParts[0] || 'Client';
      const lastName = nameParts.slice(1).join(' ') || undefined;

      const newUser = await this.prisma.user.create({
        data: {
          email: dto.guestAuth.email.toLowerCase(),
          passwordHash,
          fullName: dto.guestAuth.fullName || 'Client',
          firstName,
          lastName,
          phoneE164: dto.guestAuth.phone,
          role: Role.CLIENT,
          status: UserStatus.ACTIVE,
          clientProfile: {
            create: {
              referralCode,
              businessName: dto.guestAuth.companyName,
            },
          },
        },
      });

      activeUserId = newUser.id;

      // Generate tokens for immediate login
      authResult = await this.authService.generateTokens({
        id: newUser.id,
        email: newUser.email,
        role: newUser.role,
        fullName: newUser.fullName,
      });
    }

    const createDto: CreateWorkRequestDto = {
      outcomeDescription: dto.outcomeDescription,
      category: dto.category || 'Website Development',
      budgetType: dto.budgetType,
      budgetFixed: dto.budgetFixed,
      budgetMin: dto.budgetMin,
      budgetMax: dto.budgetMax,
      timelineType: dto.timelineType,
      deadlineDate: dto.deadlineDate,
      timeZone: dto.timeZone,
      isDraft: false,
    };

    const project = await this.createWorkRequest(activeUserId, createDto, true);

    return {
      project,
      auth: authResult
        ? {
            accessToken: authResult.accessToken,
            refreshToken: authResult.refreshToken,
            user: {
              id: activeUserId,
              email: dto.guestAuth?.email,
              fullName: dto.guestAuth?.fullName,
              role: Role.CLIENT,
            },
          }
        : undefined,
    };
  }

  /**
   * Get work request / project details
   */
  async getWorkRequest(userId: string, projectIdOrCode: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });
    if (!user) {
      throw new NotFoundException('User not found');
    }

    const project = await this.prisma.project.findFirst({
      where: {
        OR: [{ id: projectIdOrCode }, { projectCode: projectIdOrCode }],
      },
      include: {
        client: {
          select: {
            id: true,
            email: true,
            fullName: true,
            avatarUrl: true,
            role: true,
          },
        },
        supervisor: true,
        attachments: true,
        phases: { orderBy: { order: 'asc' } },
        milestones: { orderBy: { order: 'asc' } },
        activities: { orderBy: { createdAt: 'desc' } },
      },
    });

    if (!project) {
      throw new NotFoundException(`Project "${projectIdOrCode}" not found`);
    }

    // Access control: only owner, supervisor, admin, or founder can view
    const isOwner = project.clientId === userId;
    const isStaff = ([Role.ADMIN, Role.SUPERVISOR, Role.FOUNDER, Role.SUPPORT] as Role[]).includes(
      user.role,
    );
    if (!isOwner && !isStaff) {
      throw new ForbiddenException('You do not have permission to view this project');
    }

    return project;
  }

  /**
   * List drafts for user
   */
  async getDrafts(userId: string) {
    return await this.prisma.project.findMany({
      where: {
        clientId: userId,
        status: ProjectStatus.DRAFT,
      },
      include: {
        supervisor: true,
        attachments: true,
        phases: { orderBy: { order: 'asc' } },
      },
      orderBy: { updatedAt: 'desc' },
    });
  }

  /**
   * Update draft work request or submit it
   */
  async updateDraft(userId: string, draftId: string, dto: UpdateDraftDto) {
    const project = await this.prisma.project.findUnique({
      where: { id: draftId },
    });

    if (!project) {
      throw new NotFoundException('Draft not found');
    }

    if (project.clientId !== userId) {
      throw new ForbiddenException('You can only update your own drafts');
    }

    if (project.status !== ProjectStatus.DRAFT) {
      throw new BadRequestException('Only projects in DRAFT status can be edited as drafts');
    }

    const categoryEnum = dto.category
      ? this.mapCategoryStringToEnum(dto.category)
      : project.category;

    let assignedSupervisorId = project.supervisorId;
    if (dto.category && dto.category !== project.category) {
      const allSupervisors = await this.prisma.supervisor.findMany();
      const newSup = this.pickSupervisorForCategory(categoryEnum, allSupervisors);
      assignedSupervisorId = newSup?.id || project.supervisorId;
    }

    // AD-9: recount the deadline's moment when the day or the time zone is sent.
    let deadlineChange: { deadlineAt?: Date | null; clientTimeZone?: string } = {};
    if (dto.deadlineDate !== undefined || dto.timeZone !== undefined) {
      const clientTimeZone = resolveTimeZone(dto.timeZone ?? project.clientTimeZone);
      const day = dto.deadlineDate ? dto.deadlineDate : project.deadlineDate;
      deadlineChange = {
        clientTimeZone,
        deadlineAt: chosenDayDeadline(day, clientTimeZone)?.at ?? null,
      };
    }

    // Check if submitting
    const willSubmit = dto.submit === true || dto.isDraft === false;
    const newStatus = willSubmit ? ProjectStatus.UNDER_REVIEW : ProjectStatus.DRAFT;

    const submitted = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.project.update({
        where: { id: draftId },
        data: {
          title: dto.title ?? project.title,
          category: categoryEnum,
          supervisorId: assignedSupervisorId,
          outcomeDescription: dto.outcomeDescription ?? project.outcomeDescription,
          detailedDescription: dto.detailedDescription ?? project.detailedDescription,
          requiredFeatures: dto.requiredFeatures ?? project.requiredFeatures,
          referenceLinks: dto.referenceLinks ?? project.referenceLinks,
          preferredTech: dto.preferredTech ?? project.preferredTech,
          additionalNotes: dto.additionalNotes ?? project.additionalNotes,
          budgetMin: dto.budgetMin ?? project.budgetMin,
          budgetMax: dto.budgetMax ?? project.budgetMax,
          budgetFixed: dto.budgetFixed ?? project.budgetFixed,
          currency: dto.currency ?? project.currency,
          deadlineDate: dto.deadlineDate ? new Date(dto.deadlineDate) : project.deadlineDate,
          ...deadlineChange,
          deadlineText: dto.deadlineText ?? project.deadlineText,
          status: newStatus,
          progress: willSubmit ? 5 : project.progress,
        },
        include: {
          supervisor: true,
          attachments: true,
          phases: { orderBy: { order: 'asc' } },
          milestones: { orderBy: { order: 'asc' } },
          activities: { orderBy: { createdAt: 'desc' } },
        },
      });

      if (willSubmit) {
        // Create activity
        await tx.projectActivity.create({
          data: {
            projectId: draftId,
            type: 'STATUS_UPDATE',
            title: 'Draft Submitted for Review',
            description: `Project ${project.projectCode} was submitted by client for technical review.`,
            authorName: 'Client',
            authorRole: 'CLIENT',
          },
        });

        // Create notification
        await tx.notification.create({
          data: {
            userId,
            category: 'work',
            title: 'Work Request Submitted',
            message: `Your project "${updated.title}" has been submitted for review.`,
            projectId: draftId,
            projectTitle: updated.title,
            actionRoute: `/work/${draftId}`,
            isRead: false,
          },
        });
      }

      return updated;
    });

    if (willSubmit) {
      // After commit: the client thread opens with one "Task submitted" line (CH-002).
      await this.chatLifecycle.onProjectEvent(draftId, 'task_submitted', {
        eventId: `${draftId}:task_submitted`,
      });
    }
    return submitted;
  }

  /**
   * Delete draft
   */
  async deleteDraft(userId: string, draftId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: draftId },
    });

    if (!project) {
      throw new NotFoundException('Draft not found');
    }

    if (project.clientId !== userId) {
      throw new ForbiddenException('You can only delete your own drafts');
    }

    if (project.status !== ProjectStatus.DRAFT) {
      throw new BadRequestException('Cannot delete projects that are already submitted');
    }

    await this.prisma.project.delete({
      where: { id: draftId },
    });

    return {
      success: true,
      message: 'Draft deleted successfully',
    };
  }

  /**
   * Process uploaded attachment file
   */
  async handleFileUpload(file: any) {
    if (!file) {
      throw new BadRequestException('File is required');
    }

    const uploadDir = path.join(process.cwd(), 'uploads', 'projects');
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }

    const originalName = file.originalname || 'attachment';
    const sanitizedName = originalName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const uniqueFileName = `${Date.now()}-${uuidv4().substring(0, 8)}-${sanitizedName}`;
    const filePath = path.join(uploadDir, uniqueFileName);

    if (file.buffer) {
      fs.writeFileSync(filePath, file.buffer);
    }

    const fileUrl = `/uploads/projects/${uniqueFileName}`;

    return {
      id: uuidv4(),
      fileName: originalName,
      fileUrl,
      fileType: file.mimetype || 'application/octet-stream',
      fileSize: file.size || (file.buffer ? file.buffer.length : 0),
    };
  }
}
