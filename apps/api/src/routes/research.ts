import type { FastifyPluginAsync } from 'fastify';
import type { AppConfig } from '../config.js';
import { ApiError } from '../errors.js';
import { researchVenueFacts } from '../services/venue-research.js';

type ResearchBody = {
  placeId?: unknown;
  venueName?: unknown;
  officialWebsiteUrl?: unknown;
  visitDate?: unknown;
};

function asOptionalString(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string') {
    throw new ApiError('VALIDATION_FAILED', `${field} must be a string.`, 400);
  }
  return value.trim();
}

export function researchRoutes(config: AppConfig): FastifyPluginAsync {
  return async (app) => {
    app.post('/research/venue-facts', async (request, reply) => {
      const body = (request.body ?? {}) as ResearchBody;
      const officialWebsiteUrl = asOptionalString(body.officialWebsiteUrl, 'officialWebsiteUrl');
      if (!officialWebsiteUrl) {
        throw new ApiError('VALIDATION_FAILED', 'officialWebsiteUrl is required.', 400);
      }

      // Explicitly reject private planner fields if a client smuggles them.
      const bannedKeys = [
        'requirements',
        'requirementProfile',
        'profile',
        'clearWidthCm',
        'wheelchairWidth',
        'diagnosis',
        'privatePlannerState',
      ];
      for (const key of bannedKeys) {
        if (Object.prototype.hasOwnProperty.call(body, key)) {
          throw new ApiError(
            'BAD_REQUEST',
            'Private requirement fields are not accepted by venue research.',
            400,
            { code: 'PRIVATE_DATA_REJECTED', field: key },
          );
        }
      }

      const result = await researchVenueFacts(config, {
        placeId: asOptionalString(body.placeId, 'placeId'),
        venueName: asOptionalString(body.venueName, 'venueName'),
        officialWebsiteUrl,
        visitDate: asOptionalString(body.visitDate, 'visitDate'),
      });

      return reply.code(200).send({
        schemaVersion: '1.0',
        ...result,
      });
    });
  };
}
