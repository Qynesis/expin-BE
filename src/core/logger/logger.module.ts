import type { IncomingMessage, ServerResponse } from 'node:http';
import { Module } from '@nestjs/common';
import { LoggerModule as PinoLoggerModule } from 'nestjs-pino';
import pino from 'pino';
import { loadEnv } from '../config/env.js';
import { buildLoggerOptions } from './logger.options.js';
import { requestIdFor } from './request-id.js';

export { REQUEST_ID_HEADER } from './request-id.js';

const urlOf = (req: IncomingMessage) => (req as IncomingMessage & { originalUrl?: string }).originalUrl ?? req.url;

@Module({
  imports: [
    PinoLoggerModule.forRootAsync({
      useFactory: () => {
        const env = loadEnv();
        return {
          pinoHttp: {
            ...buildLoggerOptions(env),
            // Correlate every log line of a request; honour upstream IDs (LB / gateway).
            genReqId: (req: IncomingMessage, res: ServerResponse) => requestIdFor(req, res),
            customLogLevel: (_req, res, err) => {
              if (err || res.statusCode >= 500) return 'error';
              if (res.statusCode >= 400) return 'warn';
              return 'info';
            },
            // one readable line per request: "GET /api/v1/users 200 34ms"
            // originalUrl: Express rewrites req.url inside routers (it would lose the /api/v1 prefix)
            customSuccessMessage: (req: IncomingMessage, res: ServerResponse, ms: number) => `${req.method} ${urlOf(req)} ${res.statusCode} ${Math.round(ms)}ms`,
            customErrorMessage: (req: IncomingMessage, res: ServerResponse) => `${req.method} ${urlOf(req)} ${res.statusCode} failed`,
            // Health probes would drown the logs.
            autoLogging: {
              ignore: (req: IncomingMessage) => req.url?.includes('/health') ?? false,
            },
            serializers: {
              err: pino.stdSerializers.err,
              req: (req: { id: string; method: string; url: string; remoteAddress?: string }) => ({
                id: req.id,
                method: req.method,
                url: req.url,
                ip: req.remoteAddress,
              }),
              res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
            },
          },
        };
      },
    }),
  ],
})
export class LoggerModule {}
