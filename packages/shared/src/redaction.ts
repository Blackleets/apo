const SECRET_PATTERNS = [
  /(sk-[A-Za-z0-9]{10,})/g,
  /(api[_-]?key\s*[:=]\s*)([A-Za-z0-9_-]{8,})/gi,
  /(token\s*[:=]\s*)([A-Za-z0-9_-]{8,})/gi,
  /(bearer\s+)([A-Za-z0-9_.-]{8,})/gi,
  /([A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/g
];

function redactString(input: string): string {
  return SECRET_PATTERNS.reduce((value, pattern) => {
    return value.replace(pattern, (...args: string[]) => {
      if (args.length >= 3 && typeof args[1] === 'string' && typeof args[2] === 'string') {
        return `${args[1]}[REDACTED]`;
      }
      return '[REDACTED]';
    });
  }, input);
}

export function redactSecrets<T>(value: T): T {
  if (typeof value === 'string') {
    return redactString(value) as T;
  }

  if (Array.isArray(value)) {
    return value.map((item) => redactSecrets(item)) as T;
  }

  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, entry]) => [key, redactSecrets(entry)])
    ) as T;
  }

  return value;
}
