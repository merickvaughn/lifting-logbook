import { Logger } from '@nestjs/common';

/**
 * The logger every import use case writes to. Its context stays `ImportController`, as it was
 * before the use cases left the controller (#1665), so log queries keep finding these lines.
 */
export const importLogger = new Logger('ImportController');
