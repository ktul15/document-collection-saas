import type { Logger } from './logger.js';

interface ShutdownOptions {
  logger: Logger;
  timeoutMs: number;
  close: () => Promise<void>;
  forceClose: () => void;
  exit?: (code: number) => void;
  markFailure?: () => void;
}

export function createShutdown({
  logger,
  timeoutMs,
  close,
  forceClose,
  exit = (code) => process.exit(code),
  markFailure = () => {
    process.exitCode = 1;
  },
}: ShutdownOptions) {
  let stopping = false;
  let completion: Promise<void> | undefined;
  const signal = () => {
    void stop();
  };
  function detach() {
    process.off('SIGINT', signal);
    process.off('SIGTERM', signal);
  }
  function stop(): Promise<void> {
    if (completion) return completion;
    stopping = true;
    completion = (async () => {
      logger('info', 'shutdown.started');
      let timedOut = false;
      const deadline = setTimeout(() => {
        timedOut = true;
        logger('error', 'shutdown.timeout');
        try {
          forceClose();
        } finally {
          exit(1);
        }
      }, timeoutMs);
      try {
        await close();
        if (!timedOut) logger('info', 'shutdown.completed');
      } catch {
        logger('error', 'shutdown.failed');
        markFailure();
        try {
          forceClose();
        } finally {
          exit(1);
        }
      } finally {
        clearTimeout(deadline);
        detach();
      }
    })();
    return completion;
  }
  return {
    isShuttingDown: () => stopping,
    stop,
    installSignalHandlers() {
      process.on('SIGINT', signal);
      process.on('SIGTERM', signal);
      return detach;
    },
  };
}
