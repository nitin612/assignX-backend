import { IsNotEmpty, IsUrl, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class UpdateAvatarDto {
  @ApiProperty({ example: 'https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?w=200' })
  @IsNotEmpty()
  @MaxLength(2048)
  @IsUrl(
    { protocols: ['http', 'https'], require_protocol: true },
    { message: 'avatarUrl must be a valid URL' },
  )
  avatarUrl: string;
}
