import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
  MaxLength,
  ValidateBy,
  ValidateIf,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { parseHttpUrl } from '@lifting-logbook/core';
import type { LiftProgressionType, PatchLiftMetadataRequest } from '@lifting-logbook/types';
import { trimString } from './create-lift-modification.dto';
import { IsLiftProgression, IsProgressionIncrement, IsProgressionReps } from './progression.validation';

/**
 * The longest how-to link a lifter can save (#2293). Neither the proposal nor #2284 names a number;
 * 500 matches the other free-text caps here (a modification's description) and holds any real
 * video link with room to spare.
 */
export const MAX_DEMO_URL_LENGTH = 500;

/** An `https://` address with a character core's parser refuses, which needs its own message. */
const UNUSABLE_CHARACTER = /^https:\/\/.*[\s"<>\\^`{|}]/i;

/**
 * An https URL with a host (#2284 decision 8). Any host is allowed, since it is the lifter's own
 * choice; every other scheme is refused, `http:`, `javascript:` and `data:` among them, because the
 * web renders it as a link. Core's parser must read it too, since `liftDemoLink` shows only a link
 * that parser accepts: `new URL` alone takes `https:example.com`, which would save and never show.
 */
function isLifterDemoUrl(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return url.protocol === 'https:' && parseHttpUrl(value) !== undefined;
}

const IsLifterDemoUrl = () =>
  ValidateBy({
    name: 'isLifterDemoUrl',
    validator: {
      validate: isLifterDemoUrl,
      defaultMessage: (args) =>
        typeof args?.value === 'string' && UNUSABLE_CHARACTER.test(args.value)
          ? 'Your how-to video link can\'t contain a space or any of these characters: " < > \\ ^ ` { | }'
          : 'Your how-to video link must be a web address starting with https://',
    },
  });

// Checked unless the key is absent. `@IsOptional()` also skips `null`, which these non-nullable
// columns can't hold: Prisma rejects it with a validation error no filter maps, so the client got
// a 500 instead of a 400 (#1017 review; update-custom-lift.dto.ts has the same fix for #893).
const unlessAbsent = ValidateIf((_: object, value: unknown) => value !== undefined);

export class PatchLiftMetadataDto implements PatchLiftMetadataRequest {
  @unlessAbsent
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  muscleGroups?: string[];

  @unlessAbsent
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  secondaryMuscleGroups?: string[];

  @unlessAbsent
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  substitutions?: string[];

  // What `substitutions` replaces, as the page showed it (#2536): the save is refused when the
  // stored list differs. Only with `substitutions`, which the controller checks.
  @unlessAbsent
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  expectedSubstitutions?: string[];

  @unlessAbsent
  @IsBoolean()
  foundational?: boolean;

  // The progression fields (#1210). `null` clears one, so the lifter's default applies;
  // `@IsOptional` skips the checks for null as well as undefined.
  @IsOptional()
  @IsLiftProgression()
  progression?: LiftProgressionType | null;

  @IsOptional()
  @IsProgressionIncrement()
  progressionIncrement?: number | null;

  // Checked against `repsHigh` here when both are sent; the controller checks a partial
  // patch against the stored row.
  @IsOptional()
  @IsProgressionReps('repsHigh')
  repsLow?: number | null;

  @IsOptional()
  @IsProgressionReps()
  repsHigh?: number | null;

  // The lifter's own how-to link (#2293), trimmed first. `null` clears it, so the catalog's video
  // or the search link shows; `@IsOptional` skips the checks for null as well as undefined.
  @Transform(trimString, { toClassOnly: true })
  @IsOptional()
  @IsString()
  @MaxLength(MAX_DEMO_URL_LENGTH, {
    message: `Your how-to video link can be at most ${MAX_DEMO_URL_LENGTH} characters`,
  })
  @IsLifterDemoUrl()
  demoUrl?: string | null;
}
