import 'reflect-metadata';
import { createRequire } from 'node:module';
import type { INestApplication, Type } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import express from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { toNodeHandler } from 'better-auth/node';
import { buildOpenApiDocument, ROUTES, type RouteContract } from '@fsm/contracts';
import { AppModule } from './app.module.js';
import { assertContractCoverage } from './common/contract-coverage.js';
import { ProblemFilter } from './common/problem.filter.js';
import { requestContextMiddleware } from './common/request-context.js';
import type { AppConfig } from './config.js';
import { createLogger, PinoNestLogger } from './logger.js';
import { originCheck } from './common/origin-check.js';
import { AUTH, type Auth } from './modules/identity/auth.js';

export const API_PREFIX = 'api/v1';

export interface CreateAppOptions {
  /** Test seams: throwaway controllers and their contracts. */
  extraControllers?: Type[];
  routes?: readonly RouteContract[];
}

export async function createApp(
  config: AppConfig,
  options: CreateAppOptions = {},
): Promise<INestApplication> {
  const logger = createLogger(config);
  const routes = options.routes ?? ROUTES;
  const app = await NestFactory.create<NestExpressApplication>(
    AppModule.register(config, options.extraControllers),
    { logger: new PinoNestLogger(logger), bodyParser: false },
  );

  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
  app.use(requestContextMiddleware);
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => (req as unknown as { id: string }).id,
      autoLogging: { ignore: (req) => req.url?.startsWith(`/${API_PREFIX}/health`) ?? false },
    }),
  );
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: { 'style-src': ["'self'", "'unsafe-inline'"], 'img-src': ["'self'", 'data:'] },
      },
    }),
  );
  // Better Auth reads its own request bodies, so it is mounted before the JSON parser (ADR-0003).
  const server = app.getHttpAdapter().getInstance() as express.Express;
  server.all('/api/auth/{*path}', toNodeHandler(app.get<Auth>(AUTH)));
  app.use(`/${API_PREFIX}`, originCheck([config.webOrigin, config.publicUrl]));
  app.use(
    express.json({
      limit: '1mb',
      // FIN-006: provider webhooks are verified over the exact bytes received.
      verify: (req, _res, buf) => {
        (req as unknown as { rawBody?: Buffer }).rawBody = buf;
      },
    }),
  );
  app.enableCors({ origin: config.webOrigin, credentials: true });
  app.setGlobalPrefix(API_PREFIX);
  app.useGlobalFilters(new ProblemFilter(logger));

  if (config.apiDocsEnabled) mountApiDocs(app, routes);

  await app.init();
  assertContractCoverage(app, routes);
  return app;
}

/** Serves the generated OpenAPI document and a Swagger UI page without inline scripts. */
function mountApiDocs(app: NestExpressApplication, routes: readonly RouteContract[]) {
  const document = buildOpenApiDocument(routes);
  const require = createRequire(import.meta.url);
  const uiDir = (require('swagger-ui-dist') as { getAbsoluteFSPath(): string }).getAbsoluteFSPath();
  const server = app.getHttpAdapter().getInstance() as express.Express;

  server.get('/api/docs/openapi.json', (_req, res) => {
    res.json(document);
  });
  server.get('/api/docs/init.js', (_req, res) => {
    res
      .type('application/javascript')
      .send(
        "window.ui = SwaggerUIBundle({ url: '/api/docs/openapi.json', dom_id: '#ui', deepLinking: true });",
      );
  });
  server.use('/api/docs/assets', express.static(uiDir, { index: false }));
  server.get('/api/docs', (_req, res) => {
    res.type('html').send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>FSM API</title>
<link rel="stylesheet" href="/api/docs/assets/swagger-ui.css"></head>
<body><div id="ui"></div>
<script src="/api/docs/assets/swagger-ui-bundle.js"></script>
<script src="/api/docs/init.js"></script></body></html>`);
  });
}
