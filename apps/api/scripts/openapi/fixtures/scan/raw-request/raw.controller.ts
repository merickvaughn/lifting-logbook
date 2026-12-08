// A controller the scanner must refuse (scan-controllers.spec.ts): it reads @Req() itself.
import { Controller, Post, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';

@Controller('raw')
export class RawController {
  @Post()
  read(@Req() req: FastifyRequest): string {
    return String(req.body);
  }
}
