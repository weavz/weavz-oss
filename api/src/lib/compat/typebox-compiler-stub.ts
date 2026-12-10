/**
 * Stub for @sinclair/typebox/compiler in CF Workers.
 *
 * The real module uses `new Function()` at module load time for runtime
 * schema compilation, which is blocked by CF Workers' security sandbox.
 * Shard workers don't use TypeBox compilation — it's only pulled in
 * transitively via @activepieces/shared flow operations.
 */

export const ValueErrorType = {} as Record<string, number>

export class ValueErrorIterator {
  [Symbol.iterator]() {
    return { next: () => ({ done: true as const, value: undefined }) }
  }
}

export class TypeCheck<T = unknown> {
  constructor(private schema: T) {}
  test(_value: unknown): boolean { return true }
  errors(_value: unknown): ValueErrorIterator { return new ValueErrorIterator() }
  code(): string { return '' }
}

export class TypeCompilerUnknownTypeError extends Error {
  constructor(public schema: unknown) { super('TypeCompiler: Unknown type') }
}

export class TypeCompilerTypeGuardError extends Error {
  constructor(public schema: unknown) { super('TypeCompiler: TypeGuard error') }
}

export const Policy = {
  IsExactOptionalProperty: (_value: string, _key: string) => false,
  IsObjectLike: (_value: unknown) => typeof _value === 'object' && _value !== null,
  IsRecordLike: (_value: unknown) => false,
  IsNumberLike: (_value: unknown) => typeof _value === 'number',
  IsVoidLike: (_value: unknown) => _value === undefined || _value === null,
}

export const TypeCompiler = {
  Compile<T>(_schema: T, _references?: unknown[]): TypeCheck<T> {
    return new TypeCheck(_schema)
  },
  Code<T>(_schema: T, _references?: unknown[]): string {
    return ''
  },
}
