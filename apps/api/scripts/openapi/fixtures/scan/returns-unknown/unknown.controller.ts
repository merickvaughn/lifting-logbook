// A controller the scanner must refuse (scan-controllers.spec.ts): its return type says nothing.
import { Controller, Get } from '@nestjs/common';

@Controller('unknown')
export class UnknownController {
  @Get()
  read(): unknown {
    return {};
  }
}
