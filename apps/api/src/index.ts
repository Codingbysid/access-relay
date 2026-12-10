import Fastify from 'fastify';
import { loadConfig } from './config.js';
import { buildServer } from './server.js';

/**
 * Cloud Run requires the process to listen on $PORT quickly.
 * If config/secrets are wrong, still bind and expose the boot error on /health/*
 * so the revision is diagnosable instead of a generic "failed to listen" timeout.
 */
async function main() {
  const port = Number(process.env.PORT ?? '8080');
  const host = '0.0.0.0';

  let app;
  let bootError: string | null = null;

  try {
    const config = loadConfig();
    app = await buildServer({ config });
  } catch (error) {
    bootError = error instanceof Error ? error.message : String(error);
    console.error('BOOT_FAILED:', bootError);
    app = Fastify({ logger: true });
    app.get('/api/v1/health/live', async () => ({
      status: 'boot_failed',
      error: bootError,
    }));
    app.get('/api/v1/health/ready', async (_request, reply) =>
      reply.code(503).send({ status: 'boot_failed', error: bootError }),
    );
    app.get('/*', async (_request, reply) =>
      reply.code(503).send({
        error: {
          code: 'BOOT_FAILED',
          message: bootError,
        },
      }),
    );
  }

  await app.listen({ port, host });
  if (bootError) {
    app.log.error(`AccessRelay API bound on :${port} but boot failed: ${bootError}`);
  } else {
    app.log.info(`AccessRelay API listening on http://${host}:${port}`);
  }

  let closing = false;
  const shutdown = async (signal: NodeJS.Signals) => {
    if (closing) return;
    closing = true;
    app.log.info({ signal }, 'Shutting down AccessRelay API');
    try {
      await app.close();
      process.exit(0);
    } catch (err) {
      app.log.error({ err }, 'Error while closing AccessRelay API');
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
