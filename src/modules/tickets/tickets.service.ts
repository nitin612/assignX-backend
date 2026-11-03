import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma/prisma.service';
import { CreateTicketDto } from './dto/create-ticket.dto';

@Injectable()
export class TicketsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * List tickets for authenticated user
   */
  async getTickets(userId: string) {
    const count = await this.prisma.supportTicket.count({ where: { userId } });
    if (count === 0) {
      await this.seedDemoTicket(userId);
    }

    return this.prisma.supportTicket.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * Create a support / dispute ticket
   */
  async createTicket(userId: string, dto: CreateTicketDto) {
    const ticket = await this.prisma.supportTicket.create({
      data: {
        userId,
        subject: dto.subject,
        issueType: dto.issueType,
        description: dto.description,
        projectId: dto.projectId,
        projectTitle: dto.projectTitle,
        status: 'Open',
      },
    });

    return {
      success: true,
      message: 'Support ticket submitted successfully. A supervisor lead will review your case within 24 hours.',
      ticket,
    };
  }

  /**
   * Get single ticket by ID
   */
  async getTicketById(userId: string, ticketId: string) {
    const ticket = await this.prisma.supportTicket.findFirst({
      where: { id: ticketId, userId },
    });

    if (!ticket) {
      throw new NotFoundException('Support ticket not found');
    }

    return ticket;
  }

  private async seedDemoTicket(userId: string) {
    await this.prisma.supportTicket.create({
      data: {
        userId,
        subject: 'Figma Component Tokens & Export Spec Clarification',
        issueType: 'Deliverable Quality Mismatch',
        description: 'Need additional typography specs for secondary button states on mobile.',
        projectTitle: 'E-Commerce Mobile App UI/UX Redesign',
        status: 'Under Investigation',
      },
    });
  }
}

