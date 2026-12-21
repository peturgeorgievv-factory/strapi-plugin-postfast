/** A problem the editor can act on, shown as it is in the admin. */
export class PluginError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'PluginError';
    this.code = code;
  }
}

/** True for a unique-constraint violation on SQLite, PostgreSQL or MySQL/MariaDB. */
export const isUniqueViolation = (error: unknown): boolean => {
  const seen = new Set<unknown>();
  const check = (candidate: unknown): boolean => {
    if (!candidate || typeof candidate !== 'object' || seen.has(candidate)) return false;
    seen.add(candidate);
    const { code, errno, message, cause, original, nativeError } = candidate as Record<
      string,
      unknown
    >;
    if (code === '23505' || code === 'ER_DUP_ENTRY' || errno === 1062) return true;
    if (typeof code === 'string' && code.startsWith('SQLITE_CONSTRAINT_UNIQUE')) return true;
    if (
      typeof message === 'string' &&
      /UNIQUE constraint failed|duplicate key value|Duplicate entry/i.test(message)
    ) {
      return true;
    }
    return check(cause) || check(original) || check(nativeError);
  };
  return check(error);
};

export const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : typeof error === 'string' ? error : 'Unknown error';
