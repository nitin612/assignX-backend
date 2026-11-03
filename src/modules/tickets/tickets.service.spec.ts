import { Test, TestingModule } from '@nestjs/testing';
import { TicketsService } from './tickets.service';
import { PrismaService } from '../../database/prisma/prisma.service';
import { NotFoundException } from '@nestjs/common';

describe('TicketsService', () => {
  let service: TicketsService;
  let prisma: any;

  beforeEach(async () => {
    prisma = {
      supportTicket: {
        findMany: jest.fn(),
        findFirst: jest.fn(),
        create: jest.fn(),
        count: jest.fn(),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TicketsService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    service = module.get<TicketsService>(TicketsService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('getTickets', () => {
    it('should return tickets list for user', async () => {
      prisma.supportTicket.count.mockResolvedValue(1);
      prisma.supportTicket.findMany.mockResolvedValue([
        { id: 't-1', subject: 'Delay issue', status: 'Open' },
      ]);

      const result = await service.getTickets('user-1');
      expect(result).toHaveLength(1);
      expect(result[0].subject).toBe('Delay issue');
    });
  });

  describe('createTicket', () => {
    it('should create support ticket with status Open', async () => {
      prisma.supportTicket.create.mockResolvedValue({
        id: 't-2',
        subject: 'Milestone delay',
        issueType: 'Timeline & Milestone Delay',
        description: 'Delayed by 3 days',
        status: 'Open',
      });

      const result = await service.createTicket('user-1', {
        subject: 'Milestone delay',
        issueType: 'Timeline & Milestone Delay',
        description: 'Delayed by 3 days',
      });

      expect(result.success).toBe(true);
      expect(result.ticket.status).toBe('Open');
    });
  });

  describe('getTicketById', () => {
    it('should return ticket if exists and owned by user', async () => {
      prisma.supportTicket.findFirst.mockResolvedValue({
        id: 't-1',
        userId: 'user-1',
        subject: 'Test Ticket',
      });

      const result = await service.getTicketById('user-1', 't-1');
      expect(result.id).toBe('t-1');
    });

    it('should throw NotFoundException if ticket not found', async () => {
      prisma.supportTicket.findFirst.mockResolvedValue(null);
      await expect(service.getTicketById('user-1', 'invalid')).rejects.toThrow(NotFoundException);
    });
  });
});

