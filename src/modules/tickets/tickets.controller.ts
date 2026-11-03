import {
  Controller,
  Get,
  Post,
  Param,
  Body,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { TicketsService } from './tickets.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser, JwtPayload } from '../auth/decorators/current-user.decorator';
import { CreateTicketDto } from './dto/create-ticket.dto';

@ApiTags('Support Tickets')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('tickets')
export class TicketsController {
  constructor(private readonly ticketsService: TicketsService) {}

  @Get()
  @ApiOperation({ summary: 'List all support and dispute resolution tickets for the authenticated client' })
  @ApiResponse({ status: 200, description: 'Tickets retrieved' })
  async getTickets(@CurrentUser() user: JwtPayload) {
    return this.ticketsService.getTickets(user.sub);
  }

  @Post()
  @ApiOperation({ summary: 'Create a new support or project dispute ticket' })
  @ApiResponse({ status: 201, description: 'Ticket created successfully' })
  async createTicket(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateTicketDto,
  ) {
    return this.ticketsService.createTicket(user.sub, dto);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get details of a specific ticket' })
  @ApiResponse({ status: 200, description: 'Ticket details retrieved' })
  @ApiResponse({ status: 404, description: 'Ticket not found' })
  async getTicketById(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
  ) {
    return this.ticketsService.getTicketById(user.sub, id);
  }
}

