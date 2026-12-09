import type { FastifyPluginAsync } from 'fastify';

export const healthRoutes: FastifyPluginAsync = async (app) => {
  app.get('/health/live', async () => ({ status: 'ok' }));

  app.get('/health/ready', async (_request, reply) => {
    try {
      await app.db.query('SELECT 1');
      return { status: 'ready' };
    } catch {
      return reply.code(503).send({
        error: {
          code: 'DEPENDENCY_UNAVAILABLE',
          message: 'Required dependency is unavailable.',
          requestId: reply.request.id,
        },
      });
    }
  });
};
