/**
 * Endpoints finos (R4, R5, R7): traducen HTTP ⇄ servicios.
 * SRP: sin SQL ni lógica de negocio aquí; todo delega en los servicios.
 */
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { DomainError } from './errors.js';
import { healthCheck } from './db.js';

export function createApp(container) {
  const { services, pool } = container;
  const app = express();

  app.use(helmet());
  app.use(cors());
  app.use(express.json({ limit: '1mb' }));

  // Healthcheck del pool (DB-25)
  app.get('/health', async (req, res, next) => {
    try {
      const ok = await healthCheck(pool);
      res.status(ok ? 200 : 503).json({ status: ok ? 'ok' : 'degraded' });
    } catch (err) {
      next(err);
    }
  });

  // POST /auth — autenticación por API Key (nunca devuelve la clave ni el hash)
  app.post('/auth', async (req, res, next) => {
    try {
      const { apiKey } = req.body ?? {};
      const session = await services.authService.authenticate(apiKey);
      res.json(session);
    } catch (err) {
      next(err);
    }
  });

  // POST /credits/consume — descuento atómico de un crédito (R5)
  app.post('/credits/consume', async (req, res, next) => {
    try {
      const { apiKey } = req.body ?? {};
      const session = await services.authService.authenticate(apiKey);
      const creditosRestantes = await services.creditService.consume(session.licenciaId);
      res.json({ licenciaId: session.licenciaId, creditosRestantes });
    } catch (err) {
      next(err);
    }
  });

  // POST /certificates/sync — Store & Forward idempotente con SHA-256 (R6, R7)
  app.post('/certificates/sync', async (req, res, next) => {
    try {
      const { apiKey, certificate } = req.body ?? {};
      const session = await services.authService.authenticate(apiKey);
      const result = await services.certificateSyncService.sync({
        licenciaId: session.licenciaId,
        certificate,
      });
      res.status(result.created ? 201 : 200).json(result);
    } catch (err) {
      next(err);
    }
  });

  app.use((req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Recurso no encontrado' } });
  });

  // Manejador único de errores: dominio → status/code; el resto → 5xx genérico
  // (SEC-DB-006: sin SQL, sin stack, sin credenciales).
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof DomainError) {
      res.status(err.status).json({ error: { code: err.code, message: err.message } });
      return;
    }
    if (err?.type === 'entity.parse.failed') {
      res.status(400).json({ error: { code: 'INVALID_JSON', message: 'JSON inválido' } });
      return;
    }
    // eslint-disable-next-line no-console
    console.error('[api] error interno:', err?.message);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Error interno' } });
  });

  return app;
}
