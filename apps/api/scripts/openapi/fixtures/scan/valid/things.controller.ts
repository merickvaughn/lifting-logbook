// A controller the scanner reads in scan-controllers.spec.ts. Nothing serves it.
import { Body, CanActivate, Controller, Get, Headers, Param, Post, Query, Req, StreamableFile, UseGuards } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { Public } from '../../../../../src/auth/public.decorator';
import { readImportForm, readUploadedCsv } from '../../../../../src/programs/import-file.util';

const THING_HEADER = 'x-thing-version';

export class CreateThingDto {
  name!: string;
  count?: number;
}

export class ListThingsQueryDto {
  page?: number;
  sort!: 'asc' | 'desc';
}

export interface Thing {
  id: string;
  name: string;
}

class CallerGuard implements CanActivate {
  canActivate(): boolean {
    return true;
  }
}

@Controller('things')
export class ThingsController {
  @Post()
  create(@Body() body: CreateThingDto, @Headers(THING_HEADER) version?: string): Thing {
    return { id: version ?? '1', name: body.name };
  }

  @Get()
  list(@Query() query: ListThingsQueryDto, @Query('tag') tag?: string): Thing[] {
    return [{ id: String(query.page), name: tag ?? query.sort }];
  }

  @Get(':id/export')
  export(@Param('id') id: string): StreamableFile {
    return new StreamableFile(Buffer.from(id), { type: 'text/csv; charset=utf-8' });
  }

  @Post('upload')
  async upload(@Req() req: FastifyRequest): Promise<void> {
    await readUploadedCsv(req);
  }

  @Post('import')
  async importForm(@Req() req: FastifyRequest): Promise<void> {
    await readImportForm(req);
  }

  @Public()
  @Post('webhook')
  @UseGuards(CallerGuard)
  webhook(): void {}
}

@Public()
@Controller('open')
export class OpenController {
  @Get()
  ping(): { ok: boolean } {
    return { ok: true };
  }
}
