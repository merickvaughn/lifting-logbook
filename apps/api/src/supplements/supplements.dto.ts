import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsString,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { INGREDIENT_UNITS, SUPPLEMENT_IMPORT_MAX, SUPPLEMENT_SLOTS, SUPPLEMENT_TEXT_MAX } from '@lifting-logbook/types/values';
import type {
  CreateSupplementMixBody,
  AddToSupplementMixBody,
  IngredientUnit,
  MoveSupplementDosesBody,
  RemoveSupplementItemsBody,
  SupplementImportBody,
  SupplementImportRowBody,
  SupplementImportUpdateBody,
  SupplementItemBody,
  SupplementNameBody,
  SupplementSettingsBody,
  SupplementSheetBody,
  SupplementSlot,
  SupplementStatus,
  SupplementStatusBody,
} from '@lifting-logbook/types';

/** 24-hour `HH:MM`. */
const CLOCK_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const STATUSES: SupplementStatus[] = ['active', 'pending'];
const TEXT = SUPPLEMENT_TEXT_MAX.text;
const NAME = SUPPLEMENT_TEXT_MAX.name;
const LIST = SUPPLEMENT_IMPORT_MAX.list;
const IMPORT_ROWS = SUPPLEMENT_IMPORT_MAX.rows;

/**
 * Optional, but not nullable: `@IsOptional()` would also let an explicit `null` through, which
 * the controller would store or fail on (#1374 review, B4). Absent skips the field's checks;
 * `null` fails them.
 */
const Optional = () => ValidateIf((_object: object, value: unknown) => value !== undefined);

export class IngredientDto {
  @IsString() @MinLength(1) @MaxLength(NAME) key!: string;
  @IsNumber({ allowNaN: false, allowInfinity: false }) @Min(0) amount!: number;
  @IsIn(INGREDIENT_UNITS) unit!: IngredientUnit;
}

export class DoseDto {
  @IsIn(SUPPLEMENT_SLOTS) slot!: SupplementSlot;
  @IsString() @MaxLength(NAME) amount!: string;
  @IsNumber({ allowNaN: false, allowInfinity: false }) @Min(0) servings!: number;
  @IsArray() @ArrayMaxSize(LIST) @IsString({ each: true }) dayTypes!: string[];
}

export class LinkDto {
  @IsString() @MaxLength(SUPPLEMENT_TEXT_MAX.linkLabel) label!: string;
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true }) @MaxLength(TEXT) url!: string;
}

/** The fields an `edited` change sets, besides the name. */
class ItemDetailsDto {
  @Optional() @IsString() @MaxLength(NAME) manufacturer?: string;
  @Optional() @IsString() @MaxLength(NAME) keyCompound?: string;
  @Optional() @IsString() @MaxLength(TEXT) purpose?: string;
  @Optional() @IsString() @MaxLength(NAME) timing?: string;
  @Optional() @IsString() @MaxLength(TEXT) shortNote?: string;
  @Optional() @IsString() @MaxLength(TEXT) longNote?: string;
  @Optional() @IsString() @MaxLength(NAME) category?: string;
  @Optional() @IsString() @MaxLength(NAME) typicalRange?: string;
  @Optional() @IsArray() @ArrayMaxSize(LIST) @ValidateNested({ each: true }) @Type(() => LinkDto)
  links?: LinkDto[];
  @Optional() @IsArray() @ArrayMaxSize(LIST) @ValidateNested({ each: true }) @Type(() => IngredientDto)
  ingredients?: IngredientDto[];
}

export class CreateSupplementItemDto extends ItemDetailsDto implements SupplementItemBody {
  @IsString() @MinLength(1) @MaxLength(NAME) name!: string;
  /** The catalog entry to copy reference content and blank fields from. Not settable on a PATCH. */
  @Optional() @IsString() @MaxLength(NAME) catalogKey?: string;
  @Optional() @IsIn(STATUSES) status?: SupplementStatus;
  @Optional() @IsBoolean() unverified?: boolean;
  @Optional() @IsArray() @ArrayMaxSize(LIST) @ValidateNested({ each: true }) @Type(() => DoseDto) doses?: DoseDto[];
}

/** What a PATCH and an import's update both change: the details, status and doses. */
class ItemChangeDto extends ItemDetailsDto {
  @Optional() @IsIn(STATUSES) status?: SupplementStatus;
  @Optional() @IsArray() @ArrayMaxSize(LIST) @ValidateNested({ each: true }) @Type(() => DoseDto) doses?: DoseDto[];
}

export class UpdateSupplementItemDto extends ItemChangeDto implements SupplementItemBody {
  @Optional() @IsString() @MinLength(1) @MaxLength(NAME) name?: string;
  /** Only `false`: confirming an item against its label can't be undone. */
  @Optional() @IsIn([false]) unverified?: false;
}

export class DayTypeDto {
  @IsString() @MinLength(1) @MaxLength(NAME) id!: string;
  @IsString() @MinLength(1) @MaxLength(NAME) name!: string;
  @Optional() @Matches(CLOCK_TIME, { message: 'sessionTime must be 24-hour HH:MM' }) sessionTime?: string;
}

export class SupplementSettingsDto implements SupplementSettingsBody {
  @Optional() @IsArray() @ArrayMaxSize(LIST) @ValidateNested({ each: true }) @Type(() => DayTypeDto)
  dayTypes?: DayTypeDto[];
  @Optional() @Matches(CLOCK_TIME, { message: 'caffeineCutoff must be 24-hour HH:MM' }) caffeineCutoff?: string;
}

/** One dose, by its position in the item's doses and the slot the client saw it in. */
export class DoseRefDto {
  @IsString() itemId!: string;
  @IsNumber({ maxDecimalPlaces: 0 }) @Min(0) index!: number;
  @IsIn(SUPPLEMENT_SLOTS) slot!: SupplementSlot;
}

export class MoveDosesDto implements MoveSupplementDosesBody {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(LIST) @IsString({ each: true }) itemIds!: string[];
  /** Moves every dose of the items in this slot. Required unless `doses` names the doses. */
  @ValidateIf((o: MoveDosesDto) => o.doses === undefined) @IsIn(SUPPLEMENT_SLOTS) from?: SupplementSlot;
  /**
   * The exact doses to move, in any slots, in one write (#1410): an item can have two doses in one
   * slot on different day types, and `from` would move both. Each must name one of `itemIds`.
   */
  @Optional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(LIST) @ValidateNested({ each: true }) @Type(() => DoseRefDto)
  doses?: DoseRefDto[];
  @IsIn(SUPPLEMENT_SLOTS) to!: SupplementSlot;
  /** Replaces the moved doses' day types when given. */
  @Optional() @IsArray() @ArrayMaxSize(LIST) @IsString({ each: true }) dayTypes?: string[];
}

export class SetStatusDto implements SupplementStatusBody {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(LIST) @IsString({ each: true }) itemIds!: string[];
  @IsIn(STATUSES) status!: SupplementStatus;
}

export class RemoveItemsDto implements RemoveSupplementItemsBody {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(LIST) @IsString({ each: true }) itemIds!: string[];
}

export class CreateMixDto implements CreateSupplementMixBody {
  @IsString() @MinLength(1) @MaxLength(NAME) name!: string;
  @IsArray() @ArrayMinSize(2) @ArrayMaxSize(LIST) @IsString({ each: true }) itemIds!: string[];
}

export class AddToMixDto implements AddToSupplementMixBody {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(LIST) @IsString({ each: true }) itemIds!: string[];
}

export class SupplementSheetDto implements SupplementSheetBody {
  /** A Google Sheets link or bare spreadsheet ID; shape is checked by `parseGoogleSheetUrl`. */
  @IsString() @MaxLength(2048) url!: string;
}

export class ImportRowDto implements SupplementImportRowBody {
  @IsString() @MinLength(1) @MaxLength(NAME) name!: string;
  @Optional() @IsString() @MaxLength(NAME) catalogKey?: string;
  @IsString() @MaxLength(NAME) amount!: string;
  @IsString() @MaxLength(NAME) timing!: string;
  @Optional() @IsString() @MaxLength(TEXT) purpose?: string;
  @IsString() @MaxLength(TEXT) shortNote!: string;
  @IsString() @MaxLength(TEXT) longNote!: string;
  @IsArray() @ArrayMaxSize(LIST) @ValidateNested({ each: true }) @Type(() => LinkDto) links!: LinkDto[];
  @IsArray() @ArrayMaxSize(LIST) @ValidateNested({ each: true }) @Type(() => DoseDto) doses!: DoseDto[];
  @IsIn(STATUSES) status!: SupplementStatus;
  @Optional() @IsString() @MaxLength(NAME) manufacturer?: string;
  @Optional() @IsString() @MaxLength(NAME) keyCompound?: string;
  @Optional() @IsString() @MaxLength(NAME) category?: string;
  @Optional() @IsString() @MaxLength(NAME) typicalRange?: string;
  @Optional() @IsArray() @ArrayMaxSize(LIST) @ValidateNested({ each: true }) @Type(() => IngredientDto)
  ingredients?: IngredientDto[];
}

/**
 * An item the import updates (#2216): the fields a PATCH changes besides the name (the file
 * matched the item by it), plus the item's id.
 */
export class ImportUpdateDto extends ItemChangeDto implements SupplementImportUpdateBody {
  @IsString() @MinLength(1) @MaxLength(NAME) itemId!: string;
}

export class ImportSupplementsDto implements SupplementImportBody {
  @IsString() @MinLength(1) @MaxLength(NAME) source!: string;
  /** Empty when the import only updates; the controller refuses an import with neither. */
  @IsArray() @ArrayMaxSize(IMPORT_ROWS) @ValidateNested({ each: true }) @Type(() => ImportRowDto) rows!: ImportRowDto[];
  @Optional() @IsArray() @ArrayMaxSize(IMPORT_ROWS) @ValidateNested({ each: true }) @Type(() => ImportUpdateDto) updates?: ImportUpdateDto[];
  /** Sheet rows the lifter skipped; logged, never stored. */
  @Optional() @IsInt() @Min(0) @Max(IMPORT_ROWS) skipped?: number;
}

/** The catalog lookup request (#1458): the typed name, empty matching nothing. */
export class SupplementCatalogLookupDto implements SupplementNameBody {
  @IsString() @MaxLength(NAME) name!: string;
}

/**
 * The label lookup request (#1381): the typed name, in the body so it stays out of the request log
 * line and the inbound span's URL.
 */
export class SupplementLabelLookupDto implements SupplementNameBody {
  @IsString() @MinLength(1) @MaxLength(NAME) name!: string;
}

/** The AI suggestion request (#1381): the typed name, and nothing else. */
export class SupplementAiSuggestionDto implements SupplementNameBody {
  @IsString() @MinLength(1) @MaxLength(NAME) name!: string;
}
