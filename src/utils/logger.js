const levels = { DEBUG: 10, INFO: 20, WARNING: 30, ERROR: 40, CRITICAL: 50 };

export function setupLogger(name, logLevel = 'INFO') {
  const threshold = levels[logLevel.toUpperCase()];
  if (threshold === undefined) {
    throw new Error(`Unknown log level: ${logLevel}`);
  }

  const write = (level, message, ...values) => {
    if (levels[level] < threshold) return;
    const timestamp = new Date().toISOString().replace('T', ' ').slice(0, 19);
    console.log(`${timestamp} - ${name} - ${level} - ${message}`, ...values);
  };

  return Object.fromEntries(
    Object.keys(levels).map((level) => [
      level.toLowerCase(),
      (message, ...values) => write(level, message, ...values),
    ]),
  );
}
