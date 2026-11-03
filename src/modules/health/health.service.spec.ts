import { Test, TestingModule } from '@nestjs/testing';
import { HealthService } from './health.service';
import { PrismaService } from '../../database/prisma/prisma.service';
import { ServiceUnavailableException } from '@nestjs/common';

describe('HealthService', () => {
  let service: HealthService;

  const mockPrismaService = {
    $queryRaw: jest.fn(),
    $connect: jest.fn(),
    $disconnect: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        HealthService,
        {
          provide: PrismaService,
          useValue: mockPrismaService,
        },
      ],
    }).compile();

    service = module.get<HealthService>(HealthService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('getLiveness', () => {
    it('should return ok status with timestamp', () => {
      const result = service.getLiveness();
      expect(result.status).toBe('ok');
      expect(result.timestamp).toBeDefined();
      expect(() => new Date(result.timestamp)).not.toThrow();
    });
  });

  describe('getReadiness', () => {
    it('should return ok when database query succeeds', async () => {
      mockPrismaService.$queryRaw.mockResolvedValue([{ '?column?': 1 }]);

      const result = await service.getReadiness();
      expect(result.status).toBe('ok');
      expect(result.checks.database).toBe('ok');
      expect(mockPrismaService.$queryRaw).toHaveBeenCalled();
    });

    it('should throw ServiceUnavailableException when database is unavailable', async () => {
      mockPrismaService.$queryRaw.mockRejectedValue(new Error('ECONNREFUSED'));

      await expect(service.getReadiness()).rejects.toThrow(ServiceUnavailableException);
    });
  });
});
