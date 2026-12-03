import {
  Controller,
  Get,
  Put,
  Post,
  Delete,
  Body,
  Param,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { UsersService } from './users.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser, JwtPayload } from '../auth/decorators/current-user.decorator';
import { UpdatePersonalInfoDto } from './dto/update-personal-info.dto';
import { UpdateAvatarDto } from './dto/update-avatar.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { UpdateCompanyDto } from './dto/update-company.dto';
import { UpdateNotificationPreferencesDto } from './dto/update-notification-preferences.dto';

@ApiTags('Users')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get('me')
  @ApiOperation({ summary: 'Get current user profile, enterprise tier, and account manager' })
  @ApiResponse({ status: 200, description: 'Profile retrieved' })
  async getMe(@CurrentUser() user: JwtPayload) {
    return this.usersService.getMe(user.sub);
  }

  @Put('me/personal-info')
  @ApiOperation({ summary: 'Update personal contact and profile details' })
  @ApiResponse({ status: 200, description: 'Personal info updated' })
  async updatePersonalInfo(
    @CurrentUser() user: JwtPayload,
    @Body() dto: UpdatePersonalInfoDto,
  ) {
    return this.usersService.updatePersonalInfo(user.sub, dto);
  }

  @Post('me/avatar')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Update user avatar photo URL' })
  @ApiResponse({ status: 200, description: 'Avatar updated' })
  async updateAvatar(
    @CurrentUser() user: JwtPayload,
    @Body() dto: UpdateAvatarDto,
  ) {
    return this.usersService.updateAvatar(user.sub, dto.avatarUrl);
  }

  @Put('me/password')
  @ApiOperation({ summary: 'Change password verifying current password' })
  @ApiResponse({ status: 200, description: 'Password changed successfully' })
  @ApiResponse({ status: 400, description: 'Current password incorrect' })
  async changePassword(
    @CurrentUser() user: JwtPayload,
    @Body() dto: ChangePasswordDto,
  ) {
    return this.usersService.changePassword(user.sub, dto);
  }

  @Get('me/company')
  @ApiOperation({ summary: 'Get company entity, GSTIN and address details' })
  @ApiResponse({ status: 200, description: 'Company details retrieved' })
  async getCompany(@CurrentUser() user: JwtPayload) {
    return this.usersService.getCompany(user.sub);
  }

  @Put('me/company')
  @ApiOperation({ summary: 'Update company entity and GSTIN details' })
  @ApiResponse({ status: 200, description: 'Company details updated' })
  async updateCompany(
    @CurrentUser() user: JwtPayload,
    @Body() dto: UpdateCompanyDto,
  ) {
    return this.usersService.updateCompany(user.sub, dto);
  }

  @Get('me/sessions')
  @ApiOperation({ summary: 'List active sessions for authenticated user' })
  @ApiResponse({ status: 200, description: 'Sessions retrieved' })
  async getSessions(@CurrentUser() user: JwtPayload) {
    return this.usersService.getSessions(user.sub);
  }

  @Delete('me/sessions/:id')
  @ApiOperation({ summary: 'Revoke an active session' })
  @ApiResponse({ status: 200, description: 'Session revoked' })
  async revokeSession(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
  ) {
    return this.usersService.revokeSession(user.sub, id);
  }

  @Get('me/notification-preferences')
  @ApiOperation({ summary: 'Get milestone and email notification preferences' })
  @ApiResponse({ status: 200, description: 'Preferences retrieved' })
  async getNotificationPreferences(@CurrentUser() user: JwtPayload) {
    return this.usersService.getNotificationPreferences(user.sub);
  }

  @Put('me/notification-preferences')
  @ApiOperation({ summary: 'Update notification and weekly digest preferences' })
  @ApiResponse({ status: 200, description: 'Preferences updated' })
  async updateNotificationPreferences(
    @CurrentUser() user: JwtPayload,
    @Body() dto: UpdateNotificationPreferencesDto,
  ) {
    return this.usersService.updateNotificationPreferences(user.sub, dto);
  }
}

