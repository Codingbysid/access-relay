const idSchema = {
  type: 'string',
  pattern: '^[A-Za-z0-9][A-Za-z0-9_-]{0,80}$',
} as const;

const httpsUrlSchema = {
  type: 'string',
  pattern: '^https://\\S+$',
  maxLength: 2000,
} as const;

const dateTimeSchema = { type: 'string', format: 'date-time', maxLength: 40 } as const;

const openingSchema = {
  type: 'string',
  pattern:
    '^(?:\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d+)?(?:Z|[+-]\\d{2}:\\d{2})|(?:[01]\\d|2[0-3]):[0-5]\\d(?::[0-5]\\d)?)$',
} as const;

const sourceSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['url', 'label', 'publisherRole'],
  properties: {
    url: httpsUrlSchema,
    label: { type: 'string', minLength: 1, maxLength: 500 },
    publisherRole: { type: 'string', minLength: 1, maxLength: 200 },
  },
} as const;

export const accessFactSchema = {
  type: 'object',
  additionalProperties: false,
  required: [
    'id',
    'subjectId',
    'property',
    'value',
    'state',
    'basis',
    'source',
    'observedAt',
    'validUntil',
  ],
  properties: {
    id: idSchema,
    subjectId: idSchema,
    property: {
      type: 'string',
      enum: ['clear_width_cm', 'step_free', 'lift_state', 'toilet_present', 'toilet_grab_rails'],
    },
    value: {
      anyOf: [
        { type: 'boolean' },
        { type: 'number' },
        { type: 'string', enum: ['operational', 'unavailable', 'unknown'] },
        { type: 'null' },
      ],
    },
    unit: { type: 'string', const: 'cm' },
    state: { type: 'string', enum: ['known', 'unknown'] },
    basis: { type: 'string', enum: ['operator_reported', 'measured', 'demo'] },
    source: sourceSchema,
    observedAt: { anyOf: [dateTimeSchema, { type: 'null' }] },
    validUntil: { anyOf: [dateTimeSchema, { type: 'null' }] },
    appliesFrom: dateTimeSchema,
    appliesUntil: dateTimeSchema,
  },
} as const;

export const requirementProfileSchema = {
  $id: 'https://accessrelay.example/schemas/requirement-profile.json',
  type: 'object',
  additionalProperties: false,
  required: ['schemaVersion', 'requirements', 'visit'],
  properties: {
    schemaVersion: { type: 'string', const: '1.0' },
    requirements: {
      type: 'array',
      maxItems: 32,
      items: {
        oneOf: [
          {
            type: 'object',
            additionalProperties: false,
            required: ['id', 'kind', 'required'],
            properties: {
              id: idSchema,
              kind: { const: 'step_free' },
              required: { type: 'boolean' },
            },
          },
          {
            type: 'object',
            additionalProperties: false,
            required: ['id', 'kind', 'value', 'required'],
            properties: {
              id: idSchema,
              kind: { const: 'min_clear_width_cm' },
              value: { type: 'number', exclusiveMinimum: 0 },
              required: { type: 'boolean' },
            },
          },
          {
            type: 'object',
            additionalProperties: false,
            required: ['id', 'kind', 'feature', 'required'],
            properties: {
              id: idSchema,
              kind: { const: 'toilet_feature' },
              feature: { type: 'string', enum: ['present', 'grab_rails'] },
              required: { type: 'boolean' },
            },
          },
          {
            type: 'object',
            additionalProperties: false,
            required: ['id', 'kind', 'text', 'required'],
            properties: {
              id: idSchema,
              kind: { const: 'unassessed' },
              text: { type: 'string', minLength: 1, maxLength: 2000 },
              required: { type: 'boolean' },
              facility: { type: 'string', enum: ['lift', 'parking', 'ramp'] },
            },
          },
        ],
      },
    },
    visit: {
      type: 'object',
      additionalProperties: false,
      required: ['startsAt', 'endsAt', 'timeZone'],
      properties: {
        startsAt: dateTimeSchema,
        endsAt: dateTimeSchema,
        timeZone: { type: 'string', minLength: 1, maxLength: 100 },
      },
    },
  },
} as const;

export const EVIDENCE_PROPERTIES = [
  'step_free_entrance',
  'clear_width_cm',
  'accessible_toilet',
  'toilet_grab_rails',
  'lift_state',
  'lift_present',
  'accessible_parking',
  'ramp_access',
] as const;

export const EVIDENCE_SOURCE_TYPES = [
  'google_places',
  'official_website',
  'agentic_venue',
  'staff_published',
  'staff_reply_logged_by_user',
] as const;

export const WEBSITE_FETCH_STATUSES = ['ok', 'blocked_by_site', 'unreachable'] as const;

export const EVIDENCE_VERIFICATION_STATES = [
  'unverified',
  'grounded_quote',
  'listing_flag',
  'staff_confirmed',
] as const;

const isoDateTimeOrNullSchema = {
  anyOf: [{ type: 'string', format: 'date-time', maxLength: 40 }, { type: 'null' }],
} as const;

export const evidenceClaimSchema = {
  type: 'object',
  additionalProperties: false,
  required: [
    'venueId',
    'branchName',
    'property',
    'value',
    'state',
    'sourceUrl',
    'sourceType',
    'supportingQuote',
    'retrievedAt',
    'observedOrPublishedAt',
    'verificationState',
  ],
  properties: {
    venueId: { type: 'string', minLength: 1, maxLength: 500 },
    branchName: { type: 'string', minLength: 1, maxLength: 500 },
    property: { type: 'string', enum: EVIDENCE_PROPERTIES },
    value: {
      anyOf: [
        { type: 'string', maxLength: 2000 },
        { type: 'number' },
        { type: 'boolean' },
        { type: 'null' },
      ],
    },
    unit: { anyOf: [{ type: 'string', maxLength: 50 }, { type: 'null' }] },
    state: { type: 'string', enum: ['known', 'unknown'] },
    sourceUrl: { type: 'string', format: 'uri', maxLength: 2000 },
    sourceType: { type: 'string', enum: EVIDENCE_SOURCE_TYPES },
    supportingQuote: { type: 'string', maxLength: 10000 },
    retrievedAt: { type: 'string', format: 'date-time', maxLength: 40 },
    observedOrPublishedAt: isoDateTimeOrNullSchema,
    appliesFrom: isoDateTimeOrNullSchema,
    appliesUntil: isoDateTimeOrNullSchema,
    verificationState: { type: 'string', enum: EVIDENCE_VERIFICATION_STATES },
    extractionMethod: { type: 'string', enum: ['gemini_grounded', 'heuristic_fallback'] },
  },
} as const;

export const venueEvidenceRecordSchema = {
  $id: 'https://accessrelay.example/schemas/venue-evidence-record.json',
  type: 'object',
  additionalProperties: false,
  required: ['schemaVersion', 'displayName', 'formattedAddress', 'claims', 'retrievedAt'],
  properties: {
    schemaVersion: { type: 'string', const: '1.0' },
    venueId: { type: 'string', minLength: 1, maxLength: 500 },
    placeId: { type: 'string', minLength: 1, maxLength: 500 },
    displayName: { type: 'string', minLength: 1, maxLength: 500 },
    formattedAddress: { type: 'string', minLength: 1, maxLength: 1000 },
    websiteUri: { type: 'string', format: 'uri', maxLength: 2000 },
    googleMapsUri: { type: 'string', format: 'uri', maxLength: 2000 },
    timeZone: { type: 'string', minLength: 1, maxLength: 100 },
    claims: { type: 'array', maxItems: 500, items: evidenceClaimSchema },
    fetchStatus: { type: 'string', enum: WEBSITE_FETCH_STATUSES },
    webFallback: {
      anyOf: [
        { type: 'null' },
        {
          type: 'object',
          additionalProperties: false,
          required: ['findings', 'searchEntryPointHtml', 'queriedAt'],
          properties: {
            findings: {
              type: 'array',
              maxItems: 20,
              items: {
                type: 'object',
                additionalProperties: false,
                required: ['needKey', 'sourceTier', 'status', 'summary', 'source'],
                properties: {
                  needKey: { type: 'string', minLength: 1, maxLength: 80 },
                  sourceTier: { type: 'string', const: 'third_party_web' },
                  status: { type: 'string', const: 'needs_confirmation' },
                  summary: { type: 'string', minLength: 1, maxLength: 2000 },
                  source: {
                    type: 'object',
                    additionalProperties: false,
                    required: ['title', 'url', 'domain', 'publishedDate', 'ageLabel'],
                    properties: {
                      title: { type: 'string', minLength: 1, maxLength: 500 },
                      url: { type: 'string', format: 'uri', maxLength: 2000 },
                      domain: { type: 'string', minLength: 1, maxLength: 300 },
                      publishedDate: { anyOf: [{ type: 'string', maxLength: 40 }, { type: 'null' }] },
                      ageLabel: { type: 'string', minLength: 1, maxLength: 80 },
                    },
                  },
                },
              },
            },
            searchEntryPointHtml: { anyOf: [{ type: 'string', maxLength: 32768 }, { type: 'null' }] },
            queriedAt: { type: 'string', format: 'date-time', maxLength: 40 },
          },
        },
      ],
    },
    attribution: {
      type: 'object',
      additionalProperties: false,
      required: ['provider'],
      properties: {
        provider: { type: 'string', minLength: 1, maxLength: 500 },
        htmlAttributions: { type: 'array', maxItems: 20, items: { type: 'string', maxLength: 2000 } },
      },
    },
    retrievedAt: { type: 'string', format: 'date-time', maxLength: 40 },
  },
} as const;

export const accessSnapshotSchema = {
  $id: 'https://accessrelay.example/schemas/access-snapshot.json',
  type: 'object',
  additionalProperties: false,
  required: [
    'schemaVersion',
    'venueId',
    'revision',
    'publishedAt',
    'dataMode',
    'timeZone',
    'facts',
    'nodes',
    'segments',
    'paths',
    'visitOptions',
    'pathInventoryComplete',
  ],
  properties: {
    schemaVersion: { type: 'string', const: '1.0' },
    venueId: idSchema,
    revision: { type: 'integer', minimum: 1 },
    publishedAt: dateTimeSchema,
    dataMode: { type: 'string', enum: ['demo', 'operator_reported'] },
    timeZone: { type: 'string', minLength: 1, maxLength: 100 },
    facts: { type: 'array', maxItems: 400, items: accessFactSchema },
    nodes: {
      type: 'array',
      maxItems: 200,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'kind'],
        properties: {
          id: idSchema,
          kind: { type: 'string', enum: ['entrance', 'junction', 'gallery', 'dining', 'toilet'] },
        },
      },
    },
    segments: {
      type: 'array',
      maxItems: 400,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'from', 'to', 'factIds'],
        properties: {
          id: idSchema,
          from: idSchema,
          to: idSchema,
          factIds: { type: 'array', maxItems: 32, uniqueItems: true, items: idSchema },
        },
      },
    },
    paths: {
      type: 'array',
      maxItems: 200,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'from', 'to', 'segmentIds', 'factIds'],
        properties: {
          id: idSchema,
          from: idSchema,
          to: idSchema,
          segmentIds: { type: 'array', minItems: 1, maxItems: 32, uniqueItems: true, items: idSchema },
          factIds: { type: 'array', maxItems: 64, uniqueItems: true, items: idSchema },
        },
      },
    },
    visitOptions: {
      type: 'array',
      minItems: 1,
      maxItems: 32,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'label', 'requiredPathIds', 'opensAt', 'closesAt'],
        properties: {
          id: idSchema,
          label: { type: 'string', minLength: 1, maxLength: 200 },
          requiredPathIds: { type: 'array', maxItems: 32, uniqueItems: true, items: idSchema },
          opensAt: openingSchema,
          closesAt: openingSchema,
        },
      },
    },
    pathInventoryComplete: { type: 'boolean' },
  },
} as const;
