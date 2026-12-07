import ts from 'typescript';

/** An OpenAPI 3.0 Schema Object, kept loose: the generator only writes it out as JSON. */
export type JsonSchema = { [key: string]: unknown };

/**
 * Turns TypeScript types into OpenAPI 3.0 schemas through the type checker, so `Pick`, `Omit`,
 * `Partial`, unions and inherited DTO fields come out as TypeScript resolves them.
 *
 * A named interface, class or type alias becomes a component in `components` and is referenced
 * by `$ref`; anonymous and generic types are written inline. The schema describes the JSON on the
 * wire: a `Date` is an ISO string, a property that may be `undefined` is optional, and `null`
 * makes a schema `nullable`. Doc comments and class-validator rules are not carried over, so a
 * reworded comment doesn't change the spec.
 */
export class SchemaRegistry {
  readonly components: Record<string, JsonSchema> = {};
  private readonly names = new Map<ts.Type, string>();
  private readonly inline = new Set<ts.Type>();

  constructor(private readonly checker: ts.TypeChecker) {}

  /** The schema for `type`: a `$ref` for a named type, otherwise written out. */
  schemaOf(type: ts.Type): JsonSchema {
    const f = type.flags;
    if (f & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return {};
    if (f & ts.TypeFlags.Null) return { nullable: true, enum: [null] };
    if (f & ts.TypeFlags.StringLiteral) return { type: 'string', enum: [(type as ts.StringLiteralType).value] };
    if (f & ts.TypeFlags.NumberLiteral) return { type: 'number', enum: [(type as ts.NumberLiteralType).value] };
    if (f & ts.TypeFlags.BooleanLiteral) return { type: 'boolean', enum: [isTrue(type)] };
    if (f & ts.TypeFlags.Boolean) return { type: 'boolean' };
    if (f & ts.TypeFlags.StringLike) return { type: 'string' };
    if (f & ts.TypeFlags.NumberLike) return { type: 'number' };
    if (f & ts.TypeFlags.Union) {
      const alias = type.aliasSymbol;
      if (alias && !type.aliasTypeArguments?.length && !(f & ts.TypeFlags.EnumLiteral)) return this.define(alias.name, type);
      return this.unionOf((type as ts.UnionType).types);
    }
    if (isDate(type)) return { type: 'string', format: 'date-time' };
    if (this.checker.isTupleType(type)) {
      const items = this.checker.getTypeArguments(type as ts.TypeReference);
      return { type: 'array', items: { anyOf: items.map((t) => this.schemaOf(t)) }, minItems: items.length, maxItems: items.length };
    }
    if (this.checker.isArrayType(type)) {
      const [item] = this.checker.getTypeArguments(type as ts.TypeReference);
      return { type: 'array', items: item ? this.schemaOf(item) : {} };
    }
    if (f & (ts.TypeFlags.Object | ts.TypeFlags.Intersection | ts.TypeFlags.NonPrimitive)) {
      const name = this.nameOf(type);
      return name ? this.define(name, type) : this.inlineObject(type);
    }
    throw new Error(`No OpenAPI schema for type ${this.checker.typeToString(type)}`);
  }

  /**
   * Adds `type` to `components` under `name` and returns its `$ref`. A second type with a name
   * already taken gets a numbered name, in the order the generator meets them.
   */
  define(name: string, type: ts.Type): JsonSchema {
    let key = this.names.get(type);
    if (!key) {
      key = name;
      for (let n = 2; key in this.components; n++) key = `${name}${n}`;
      this.names.set(type, key);
      this.components[key] = {}; // reserved first, so a type that refers to itself gets a $ref
      this.components[key] = type.flags & ts.TypeFlags.Union
        ? this.unionOf((type as ts.UnionType).types)
        : this.objectSchema(type);
    }
    return { $ref: `#/components/schemas/${key}` };
  }

  /** Whether a value of `type` may be left out: it is `undefined`, `void` or a union with one. */
  static acceptsUndefined(type: ts.Type): boolean {
    const parts = type.flags & ts.TypeFlags.Union ? (type as ts.UnionType).types : [type];
    return parts.some((t) => t.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void));
  }

  /**
   * The schema of an object property and whether it may be left out. `schema` is undefined for a
   * function-valued property, which JSON doesn't carry.
   */
  property(prop: ts.Symbol): { schema?: JsonSchema; optional: boolean } {
    const type = this.checker.getTypeOfSymbol(prop);
    const optional = (prop.flags & ts.SymbolFlags.Optional) !== 0 || SchemaRegistry.acceptsUndefined(type);
    if (type.getCallSignatures().length > 0) return { optional };
    return { schema: this.schemaOf(this.declaredType(prop.valueDeclaration) ?? type), optional };
  }

  /**
   * The type written on a property or parameter declaration. An optional property's checked type
   * is a fresh union with `undefined` that has lost its alias (`Unit | undefined` becomes
   * `'kg' | 'lb' | undefined`), so the written type keeps the alias's component. A declaration
   * inside a generic type is skipped: its written type names a type parameter.
   */
  declaredType(decl: ts.Declaration | undefined): ts.Type | undefined {
    if (!decl || !(ts.isPropertySignature(decl) || ts.isPropertyDeclaration(decl) || ts.isParameter(decl)) || !decl.type) {
      return undefined;
    }
    for (let node: ts.Node | undefined = decl.parent; node; node = node.parent) {
      if ((ts.isInterfaceDeclaration(node) || ts.isClassLike(node) || ts.isTypeAliasDeclaration(node)) && node.typeParameters?.length) {
        return undefined;
      }
    }
    return this.checker.getTypeFromTypeNode(decl.type);
  }

  private unionOf(types: readonly ts.Type[]): JsonSchema {
    const nullable = types.some((t) => t.flags & ts.TypeFlags.Null);
    let rest = types.filter((t) => !(t.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.Void)));
    // TypeScript spells `boolean` as `true | false`.
    const bools = rest.filter((t) => t.flags & ts.TypeFlags.BooleanLiteral);
    const boolean = bools.length === 2;
    if (boolean) rest = rest.filter((t) => !(t.flags & ts.TypeFlags.BooleanLiteral));
    // TypeScript orders a union's members by when the checker first created each type, which
    // shifts when unrelated code changes. Members are sorted before their schemas are made, so
    // the order `define` numbers two components that share a name in is stable too; enum values
    // and `anyOf` parts are sorted again below, as written.
    const label = (t: ts.Type) => this.checker.typeToString(t);
    rest = [...rest].sort((a, b) => (label(a) < label(b) ? -1 : label(a) > label(b) ? 1 : 0));

    let schema: JsonSchema;
    if (!boolean && rest.length > 1 && rest.every((t) => t.flags & ts.TypeFlags.StringLiteral)) {
      schema = { type: 'string', enum: rest.map((t) => (t as ts.StringLiteralType).value).sort() };
    } else if (!boolean && rest.length > 1 && rest.every((t) => t.flags & ts.TypeFlags.NumberLiteral)) {
      schema = { type: 'number', enum: rest.map((t) => (t as ts.NumberLiteralType).value).sort((a, b) => a - b) };
    } else {
      const parts = [...(boolean ? [{ type: 'boolean' }] : []), ...rest.map((t) => this.schemaOf(t))]
        .map((part) => [JSON.stringify(part), part] as const)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([, part]) => part);
      const [only] = parts;
      schema = parts.length > 1 ? { anyOf: parts } : only ?? {};
    }
    if (!nullable) return schema;
    // OpenAPI 3.0 ignores keywords next to a $ref, so a nullable reference wraps it.
    if (schema.$ref) return { allOf: [schema], nullable: true };
    // `nullable` doesn't widen an `enum`, so null is listed among the values too.
    if (Array.isArray(schema.enum)) return { ...schema, enum: [...schema.enum, null], nullable: true };
    return { ...schema, nullable: true };
  }

  /** The component name for `type`, or undefined to write it inline. */
  private nameOf(type: ts.Type): string | undefined {
    if (type.aliasSymbol) return type.aliasTypeArguments?.length ? undefined : type.aliasSymbol.name;
    const symbol = type.getSymbol();
    if (!symbol || !(symbol.flags & (ts.SymbolFlags.Interface | ts.SymbolFlags.Class))) return undefined;
    const generic = (type as ts.ObjectType).objectFlags & ts.ObjectFlags.Reference
      && this.checker.getTypeArguments(type as ts.TypeReference).length > 0;
    return generic ? undefined : symbol.name;
  }

  private inlineObject(type: ts.Type): JsonSchema {
    // An anonymous type that contains itself would recurse forever; it has no name to $ref.
    if (this.inline.has(type)) return {};
    this.inline.add(type);
    try {
      return this.objectSchema(type);
    } finally {
      this.inline.delete(type);
    }
  }

  private objectSchema(type: ts.Type): JsonSchema {
    const properties: Record<string, JsonSchema> = {};
    const required: string[] = [];
    for (const prop of this.checker.getPropertiesOfType(type)) {
      if (prop.flags & (ts.SymbolFlags.Method | ts.SymbolFlags.Prototype)) continue;
      const decl = prop.valueDeclaration;
      if (decl && ts.getCombinedModifierFlags(decl) & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected)) continue;
      const { schema, optional } = this.property(prop);
      if (!schema) continue;
      properties[prop.name] = schema;
      if (!optional) required.push(prop.name);
    }
    // JSON object keys are strings, so a number index (`Record<number, X>`) describes the same
    // values as a string one.
    const index = this.checker
      .getIndexInfosOfType(type)
      .find((info) => info.keyType.flags & (ts.TypeFlags.String | ts.TypeFlags.Number));
    const schema: JsonSchema = { type: 'object' };
    // A record type (`Record<string, X>`) has no named properties, only the index signature.
    if (!index || Object.keys(properties).length > 0) schema.properties = properties;
    if (required.length > 0) schema.required = required;
    if (index) schema.additionalProperties = this.schemaOf(index.type);
    return schema;
  }
}

function isTrue(type: ts.Type): boolean {
  return (type as ts.Type & { intrinsicName?: string }).intrinsicName === 'true';
}

function isDate(type: ts.Type): boolean {
  const symbol = type.getSymbol();
  return symbol?.name === 'Date' && (symbol.declarations ?? []).some((d) => d.getSourceFile().hasNoDefaultLib);
}
