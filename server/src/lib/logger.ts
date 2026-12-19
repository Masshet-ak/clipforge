function stamp(): string {
  return new Date().toISOString();
}

export const log = {
  info(message: string, context?: unknown) {
    if (context === undefined) console.log(`[${stamp()}] INFO  ${message}`);
    else console.log(`[${stamp()}] INFO  ${message}`, context);
  },
  warn(message: string, context?: unknown) {
    if (context === undefined) console.warn(`[${stamp()}] WARN  ${message}`);
    else console.warn(`[${stamp()}] WARN  ${message}`, context);
  },
  error(message: string, context?: unknown) {
    if (context === undefined) console.error(`[${stamp()}] ERROR ${message}`);
    else console.error(`[${stamp()}] ERROR ${message}`, context);
  },
};

/** Strip query strings and credentials before logging a URL. */
export function safeUrl(value: string | undefined): string {
  if (!value) return '';
  try {
    const url = new URL(value);
    return `${url.origin}${url.pathname}`;
  } catch {
    return value.slice(0, 120);
  }
}
