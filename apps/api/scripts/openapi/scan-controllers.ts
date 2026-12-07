import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { JsonSchema, SchemaRegistry } from './schema-registry';

export interface RouteParam {
  in: 'path' | 'query' | 'header';
  name: string;
  required: boolean;
  schema: JsonSchema;
}

export type RouteBody =
  | { contentType: 'application/json'; schema: JsonSchema }
  | { contentType: 'multipart/form-data'; schema: JsonSchema };

export type RouteResponse =
  | { kind: 'none' }
  | { kind: 'json'; schema: JsonSchema }
  | { kind: 'file'; contentType: string };

/** What the TypeScript source says about one route handler. */
export interface RouteTypes {
  params: RouteParam[];
  body?: RouteBody;
  response: RouteResponse;
  isPublic: boolean;
}

export interface ControllerScan {
  /** Keyed by `<ControllerClass>.<method>`. */
  routes: Map<string, RouteTypes>;
  registry: SchemaRegistry;
  /** Looks up a type exported from `scripts/openapi/error-bodies.ts`. */
  errorBodyType(name: string): ts.Type;
}

const HTTP_METHODS = new Set(['Get', 'Post', 'Put', 'Patch', 'Delete']);

/**
 * The file-upload helpers in `src/programs/import-file.util.ts`, which read a handler's
 * `@Req()` as multipart rather than taking a `@Body()`. `fields` says whether the form also
 * carries text fields.
 */
const MULTIPART_READERS: Record<string, { fields: boolean }> = {
  readUploadedCsv: { fields: false },
  readImportForm: { fields: true },
};

/**
 * Reads every `*.controller.ts` under `srcDir` with the TypeScript compiler and records, for each
 * route handler, the types of its body, query, path and header parameters and of what it returns.
 * The schemas go into one {@link SchemaRegistry}.
 *
 * `tsconfigPath` supplies the compiler options; apps/api's `tsconfig.typecheck.json` maps the
 * workspace packages to their source, so no package needs building first.
 */
export function scanControllers(srcDir: string, tsconfigPath: string): ControllerScan {
  const config = ts.getParsedCommandLineOfConfigFile(tsconfigPath, {}, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: (d) => {
      throw new Error(ts.flattenDiagnosticMessageText(d.messageText, '\n'));
    },
  });
  if (!config) throw new Error(`Could not read ${tsconfigPath}`);
  const controllers = listFiles(srcDir).filter((f) => f.endsWith('.controller.ts'));
  const errorBodies = path.join(__dirname, 'error-bodies.ts');
  const program = ts.createProgram([...controllers, errorBodies], { ...config.options, noEmit: true });
  const checker = program.getTypeChecker();
  const registry = new SchemaRegistry(checker);
  const routes = new Map<string, RouteTypes>();

  for (const file of controllers) {
    const source = program.getSourceFile(file);
    if (!source) throw new Error(`TypeScript did not load ${file}`);
    for (const statement of source.statements) {
      if (!ts.isClassDeclaration(statement) || !statement.name || !findDecorator(statement, 'Controller')) continue;
      for (const member of statement.members) {
        if (!ts.isMethodDeclaration(member) || !ts.isIdentifier(member.name)) continue;
        if (!decoratorsOf(member).some((d) => HTTP_METHODS.has(decoratorName(d) ?? ''))) continue;
        const key = `${statement.name.text}.${member.name.text}`;
        routes.set(key, scanRoute(member, checker, registry, isPublicRoute(statement, member)));
      }
    }
  }

  const errorSource = program.getSourceFile(errorBodies);
  if (!errorSource) throw new Error(`TypeScript did not load ${errorBodies}`);
  const errorBodyType = (name: string): ts.Type => {
    const symbol = checker.getSymbolAtLocation(errorSource)?.exports?.get(ts.escapeLeadingUnderscores(name));
    if (!symbol) throw new Error(`${errorBodies} exports no type ${name}`);
    return checker.getDeclaredTypeOfSymbol(symbol);
  };
  return { routes, registry, errorBodyType };
}

function scanRoute(
  method: ts.MethodDeclaration,
  checker: ts.TypeChecker,
  registry: SchemaRegistry,
  isPublic: boolean,
): RouteTypes {
  const params: RouteParam[] = [];
  let body: RouteBody | undefined;
  let takesRequest = false;

  for (const param of method.parameters) {
    const checked = checker.getTypeAtLocation(param);
    const optional = !!param.questionToken || !!param.initializer || SchemaRegistry.acceptsUndefined(checked);
    const type = registry.declaredType(param) ?? checked;
    for (const decorator of decoratorsOf(param)) {
      const name = decoratorName(decorator);
      const arg = stringArgument(decorator, checker);
      if (name === 'Body') {
        if (arg) throw new Error(`${describe(method)}: @Body('${arg}') is not supported; take the whole body`);
        body = { contentType: 'application/json', schema: registry.schemaOf(type) };
      } else if (name === 'Query' && arg) {
        params.push({ in: 'query', name: arg, required: !optional, schema: registry.schemaOf(type) });
      } else if (name === 'Query') {
        // `@Query() dto`: each property of the DTO is a query parameter.
        for (const prop of checker.getPropertiesOfType(type)) {
          const { schema, optional: propOptional } = registry.property(prop);
          if (schema) params.push({ in: 'query', name: prop.name, required: !propOptional, schema });
        }
      } else if (name === 'Param' && arg) {
        params.push({ in: 'path', name: arg, required: true, schema: registry.schemaOf(type) });
      } else if (name === 'Headers' && arg) {
        params.push({ in: 'header', name: arg, required: !optional, schema: registry.schemaOf(type) });
      } else if (name === 'Req') {
        takesRequest = true;
      }
    }
  }

  if (takesRequest && !body) {
    const reader = Object.entries(MULTIPART_READERS).find(([fn]) => callsFunction(method, fn));
    if (reader) {
      const schema: JsonSchema = {
        type: 'object',
        properties: { file: { type: 'string', format: 'binary' } },
        required: ['file'],
      };
      if (reader[1].fields) schema.additionalProperties = { type: 'string' };
      body = { contentType: 'multipart/form-data', schema };
    } else {
      throw new Error(
        `${describe(method)}: takes @Req() but calls none of ${Object.keys(MULTIPART_READERS).join(', ')}; ` +
          'take a @Body() or add its reader to MULTIPART_READERS',
      );
    }
  }

  return {
    params,
    ...(body && { body }),
    response: scanResponse(method, checker, registry),
    isPublic,
  };
}

/**
 * Whether a route needs no credentials. `@Public` only skips the Clerk guard: a route that also
 * has its own `@UseGuards` (the Cloud Tasks webhook checks a Google OIDC token) still takes a
 * bearer token and can answer 401.
 */
function isPublicRoute(controller: ts.ClassDeclaration, method: ts.MethodDeclaration): boolean {
  const has = (name: string) => !!findDecorator(controller, name) || !!findDecorator(method, name);
  return has('Public') && !has('UseGuards');
}

function scanResponse(method: ts.MethodDeclaration, checker: ts.TypeChecker, registry: SchemaRegistry): RouteResponse {
  const signature = checker.getSignatureFromDeclaration(method);
  if (!signature) throw new Error(`${describe(method)}: no signature`);
  const returned = checker.getReturnTypeOfSignature(signature);
  const type = checker.getAwaitedType(returned) ?? returned;
  if (type.flags & (ts.TypeFlags.Void | ts.TypeFlags.Undefined)) return { kind: 'none' };
  if (type.getSymbol()?.name === 'StreamableFile') return { kind: 'file', contentType: streamedContentType(method) };
  if (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) {
    const name = type.flags & ts.TypeFlags.Any ? 'any' : 'unknown';
    throw new Error(`${describe(method)}: returns ${name}; declare its return type so the spec can describe it`);
  }
  return { kind: 'json', schema: registry.schemaOf(type) };
}

/** The `type` a handler passes to `new StreamableFile(…, { type })`, without parameters. */
function streamedContentType(method: ts.MethodDeclaration): string {
  let found: string | undefined;
  const visit = (node: ts.Node): void => {
    if (ts.isNewExpression(node) && node.expression.getText() === 'StreamableFile') {
      const options = node.arguments?.[1];
      if (options && ts.isObjectLiteralExpression(options)) {
        for (const prop of options.properties) {
          if (ts.isPropertyAssignment(prop) && prop.name.getText() === 'type' && ts.isStringLiteralLike(prop.initializer)) {
            found = prop.initializer.text.split(';')[0]?.trim();
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(method);
  return found ?? 'application/octet-stream';
}

function callsFunction(method: ts.MethodDeclaration, name: string): boolean {
  let found = false;
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === name) found = true;
    if (!found) ts.forEachChild(node, visit);
  };
  visit(method);
  return found;
}

function decoratorsOf(node: ts.Node): readonly ts.Decorator[] {
  return ts.canHaveDecorators(node) ? ts.getDecorators(node) ?? [] : [];
}

function decoratorName(decorator: ts.Decorator): string | undefined {
  const expr = ts.isCallExpression(decorator.expression) ? decorator.expression.expression : decorator.expression;
  return ts.isIdentifier(expr) ? expr.text : undefined;
}

function findDecorator(node: ts.Node, name: string): ts.Decorator | undefined {
  return decoratorsOf(node).find((d) => decoratorName(d) === name);
}

/** The decorator's first argument when it is a string, written inline or as a constant. */
function stringArgument(decorator: ts.Decorator, checker: ts.TypeChecker): string | undefined {
  if (!ts.isCallExpression(decorator.expression)) return undefined;
  const arg = decorator.expression.arguments[0];
  if (!arg) return undefined;
  if (ts.isStringLiteralLike(arg)) return arg.text;
  const type = checker.getTypeAtLocation(arg);
  if (type.flags & ts.TypeFlags.StringLiteral) return (type as ts.StringLiteralType).value;
  return undefined;
}

function describe(method: ts.MethodDeclaration): string {
  const cls = method.parent as ts.ClassDeclaration;
  return `${cls.name?.text ?? '?'}.${method.name.getText()}`;
}

/**
 * Every file under `dir`, ordered by its `/`-separated relative path. The order decides which of
 * two types sharing a name gets the numbered component, so it mustn't depend on the OS's separator.
 */
function listFiles(dir: string): string[] {
  const key = (file: string) => path.relative(dir, file).split(path.sep).join('/');
  return walk(dir).sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
}

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}
