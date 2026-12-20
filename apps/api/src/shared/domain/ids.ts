/** A primitive type tagged with a name, so values of different kinds can't be mixed up. */
export type Brand<Value, Name extends string> = Value & { readonly __brand: Name };

/** A lowercase RFC 9562 UUID string. */
export type Uuid = Brand<string, 'Uuid'>;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Returns the value as a Uuid when it is one, otherwise undefined. */
export function parseUuid(value: string): Uuid | undefined {
  return UUID_PATTERN.test(value) ? (value as Uuid) : undefined;
}
