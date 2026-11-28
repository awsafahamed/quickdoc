import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsNumber,
  IsOptional,
  Matches,
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
} from 'class-validator';

export class AttestationAgentsQueryDto {
  @IsString()
  @Length(2, 40)
  serviceId!: string;
}

export class AttestationBookingDto {
  @IsString()
  @Length(2, 40)
  serviceId!: string;

  @IsUUID()
  agentId!: string;

  @IsString()
  @Length(5, 500)
  pickupAddress!: string;

  @IsString()
  @Length(5, 500)
  returnAddress!: string;

  @IsDateString()
  pickupDate!: string;

  @IsIn(['09:00-12:00', '12:00-15:00', '15:00-18:00'])
  pickupSlot!: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(200)
  pickupDistanceKm?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(200)
  returnDistanceKm?: number;

  /** Pickup position; with the agent's location, the server calculates the distance itself. */
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  pickupLatitude?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  pickupLongitude?: number;

  /** Return position; defaults to the pickup position. */
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  returnLatitude?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  returnLongitude?: number;

  @IsBoolean()
  express!: boolean;

  /** Optional: the person who hands over the originals (for customers booking from abroad). */
  @IsOptional()
  @IsString()
  @Length(2, 120)
  pickupContactName?: string;

  @IsOptional()
  @Matches(/^\+[1-9][0-9]{6,14}$/, { message: 'Enter the pickup contact phone number with its country code, for example +94771234567' })
  pickupContactPhone?: string;
}
