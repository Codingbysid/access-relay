import { loadConfig } from './config.js';
import { buildServer } from './server.js';

async function main() {
  const config = loadConfig();
  // Cloud Run health checks require binding on 0.0.0.0 (not 127.0.0.1).
  const host = config.nodeEnv === 'production' ? '0.0.0.0' : config.host;
  const port = config.port;
  const app = await buildServer({ config });
  await app.listen({ port, host });
  app.log.info(`AccessRelay API listening on http://${host}:${port}`);

  let closing = false;
  const shutdown = async (signal: NodeJS.Signals) => {
    if (closing) return;
    closing = true;
    app.log.info({ signal }, 'Shutting down AccessRelay API');
    try {
      await app.close();
      process.exit(0);
    } catch (error) {
      app.log.error({ error }, 'Error while closing AccessRelay API');
      process.exit(1);
    }
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
