const SECRET_KEY_FRAGMENTS = ["api_key", "apikey", "authorization", "password", "secret", "token"];
const SECRET_VALUE_PATTERNS = [
  /sk-[A-Za-z0-9_-]{12,}/g,
  /ghp_[A-Za-z0-9_]{20,}/g,
  /(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi
];

function redactString(value: string) {
  return SECRET_VALUE_PATTERNS.reduce(
    (current, pattern) =>
      current.replace(pattern, (_match, prefix: string | undefined) => (typeof prefix === "string" && prefix ? `${prefix}[redacted]` : "[redacted]")),
    value
  );
}

export function redactSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => redactSecrets(item));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => {
        const lowered = key.toLowerCase();
        if (SECRET_KEY_FRAGMENTS.some((fragment) => lowered.includes(fragment))) return [key, "[redacted]"];
        return [key, redactSecrets(item)];
      })
    );
  }
  if (typeof value === "string") return redactString(value);
  return value;
}

export function redactRows<T extends Record<string, unknown>>(rows: T[]): T[] {
  return rows.map((row) => redactSecrets(row) as T);
}
