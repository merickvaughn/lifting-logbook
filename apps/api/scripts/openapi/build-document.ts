import path from 'node:path';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from '../../src/app.module';
import { API_VERSION, configureApp } from '../../src/configure-app';
import { RouteTypes, scanControllers } from './scan-controllers';
import { JsonSchema } from './schema-registry';

const API_ROOT = path.resolve(__dirname, '../..');
const VERSION_PREFIX = `/v${API_VERSION}`;
const METHODS = ['get', 'put', 'post', 'delete', 'patch'] as const;

type Operation = {
  operationId: string;
  responses: Record<string, unknown>;
};

/**
 * Builds the OpenAPI document for the API (#1660).
 *
 * The routes come from the app itself: it is built with `configureApp`, as `main.ts` builds it,
 * and `@nestjs/swagger` lists every route with its versioned path, method and success status.
 * The schemas come from the TypeScript source: `scanControllers` reads each handler's parameter
 * and return types, which are `packages/types` interfaces that leave nothing for swagger to
 * reflect at runtime. A route the scan can't describe stops the build rather than going
 * undocumented.
 */
export async function buildOpenApiDocument(): Promise<Record<string, unknown>> {
  const app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter(), { logger: false });
  let listed;
  try {
    await configureApp(app);
    listed = SwaggerModule.createDocument(app, new DocumentBuilder().build());
  } finally {
    await app.close();
  }

  const scan = scanControllers(path.join(API_ROOT, 'src'), path.join(API_ROOT, 'tsconfig.typecheck.json'));
  const { registry } = scan;
  const apiError = registry.define('ApiErrorBody', scan.errorBodyType('ApiErrorBody'));
  const frameworkError = registry.define('FrameworkErrorBody', scan.errorBodyType('FrameworkErrorBody'));

  const paths: Record<string, Record<string, unknown>> = {};
  for (const [route, item] of Object.entries(listed.paths)) {
    // Until #1709, VERSION_NEUTRAL in configureApp also serves each versioned route at its
    // unversioned path. Those are leaving, so the spec lists only the /v1 one.
    if (!route.startsWith(`${VERSION_PREFIX}/`) && listed.paths[`${VERSION_PREFIX}${route}`]) continue;
    for (const method of METHODS) {
      const listedOp = (item as Record<string, Operation | undefined>)[method];
      if (!listedOp) continue;
      const handler = /^(\w+?)_(\w+?)(\[|_|$)/.exec(listedOp.operationId);
      if (!handler) throw new Error(`Unexpected operationId ${listedOp.operationId} on ${method.toUpperCase()} ${route}`);
      const [, controller = '', methodName = ''] = handler;
      const types = scan.routes.get(`${controller}.${methodName}`);
      if (!types) throw new Error(`No handler ${controller}.${methodName} found for ${method.toUpperCase()} ${route}`);
      paths[route] ??= {};
      paths[route][method] = operation(route, `${controller}_${methodName}`, controller, listedOp, types);
    }
  }

  const errorResponse = (description: string, schema: JsonSchema) => ({
    description,
    content: { 'application/json': { schema } },
  });
  return {
    openapi: '3.0.3',
    info: {
      title: 'Lifting Logbook API',
      version: API_VERSION,
      description:
        'Generated from apps/api by `npm run openapi -w @lifting-logbook/api`. Do not edit by hand. ' +
        'Error responses carry ApiErrorBody (ADR-053) when they have a code, and FrameworkErrorBody otherwise.',
    },
    paths,
    components: {
      securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } },
      responses: {
        BadRequest: errorResponse('The request failed validation or was refused.', { anyOf: [apiError, frameworkError] }),
        Unauthorized: errorResponse('No valid bearer token.', frameworkError),
        Error: errorResponse('Any other error, such as a 404, 409 or 503.', { anyOf: [apiError, frameworkError] }),
      },
      schemas: Object.fromEntries(Object.entries(registry.components).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
    },
    security: [{ bearer: [] }],
  };
}

function operation(
  route: string,
  operationId: string,
  controller: string,
  listed: Operation,
  types: RouteTypes,
): Record<string, unknown> {
  const status = Object.keys(listed.responses).find((code) => /^2\d\d$/.test(code)) ?? '200';
  const typedPath = new Map(types.params.filter((p) => p.in === 'path').map((p) => [p.name, p]));
  // Every {name} in the path, typed by its @Param when the handler declares one.
  const pathParams = [...route.matchAll(/\{(\w+)\}/g)].map(
    ([, name = '']) => typedPath.get(name) ??{ in: 'path' as const, name, required: true, schema: { type: 'string' } },
  );
  const parameters = [...pathParams, ...types.params.filter((p) => p.in !== 'path')];

  const response = types.response;
  const success =
    response.kind === 'json'
      ? { description: 'OK', content: { 'application/json': { schema: response.schema } } }
      : response.kind === 'file'
        ? { description: 'A file download.', content: { [response.contentType]: { schema: { type: 'string', format: 'binary' } } } }
        : { description: 'No content.' };

  return {
    operationId,
    tags: [controller.replace(/Controller$/, '')],
    ...(types.isPublic && { security: [] }),
    ...(parameters.length > 0 && { parameters }),
    ...(types.body && {
      requestBody: { required: true, content: { [types.body.contentType]: { schema: types.body.schema } } },
    }),
    responses: {
      [status]: success,
      '400': { $ref: '#/components/responses/BadRequest' },
      ...(!types.isPublic && { '401': { $ref: '#/components/responses/Unauthorized' } }),
      default: { $ref: '#/components/responses/Error' },
    },
  };
}
