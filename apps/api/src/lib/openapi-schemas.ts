import type { FastifyInstance } from 'fastify';
import {
  apiErrorSchema,
  authMeResponseSchema,
  csrfResponseSchema,
  forgotPasswordSchema,
  googleLoginSchema,
  healthLiveSchema,
  healthReadySchema,
  loginRequestSchema,
  loginSuccessSchema,
  paginationMetaSchema,
  paginationQuerySchema,
  resetPasswordSchema,
  tokenPasswordConsumeSchema,
} from '@whrep/contracts';
import type { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';

const CONTRACT_SCHEMAS: Record<string, z.ZodTypeAny> = {
  ApiError: apiErrorSchema,
  PaginationQuery: paginationQuerySchema,
  PaginationMeta: paginationMetaSchema,
  LoginRequest: loginRequestSchema,
  LoginSuccess: loginSuccessSchema,
  GoogleLoginRequest: googleLoginSchema,
  AuthMeResponse: authMeResponseSchema,
  CsrfResponse: csrfResponseSchema,
  ForgotPasswordRequest: forgotPasswordSchema,
  ResetPasswordRequest: resetPasswordSchema,
  TokenPasswordConsumeRequest: tokenPasswordConsumeSchema,
  HealthLiveResponse: healthLiveSchema,
  HealthReadyResponse: healthReadySchema,
};

/** Register shared Zod contracts as Fastify JSON schemas for OpenAPI export. */
export function registerOpenApiSchemas(app: FastifyInstance): void {
  for (const [id, schema] of Object.entries(CONTRACT_SCHEMAS)) {
    const json = zodToJsonSchema(schema, { name: id, $refStrategy: 'none' }) as Record<
      string,
      unknown
    >;
    delete json.$schema;
    app.addSchema({ $id: id, ...json });
  }
}

export const openApiRefs = {
  apiError: { $ref: 'ApiError#' },
  paginationQuery: { $ref: 'PaginationQuery#' },
  paginationMeta: { $ref: 'PaginationMeta#' },
  loginRequest: { $ref: 'LoginRequest#' },
  loginSuccess: { $ref: 'LoginSuccess#' },
  authMeResponse: { $ref: 'AuthMeResponse#' },
  csrfResponse: { $ref: 'CsrfResponse#' },
  healthLive: { $ref: 'HealthLiveResponse#' },
  healthReady: { $ref: 'HealthReadyResponse#' },
};