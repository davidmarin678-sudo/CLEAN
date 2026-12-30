#!/usr/bin/env node
/**
 * Punto de entrada de la API (Módulo 1 del PDF): Express en :4000.
 * Uso: npm start
 */
import 'dotenv/config';
import { createContainer } from './container.js';
import { createApp } from './server.js';

const container = createContainer();
const app = createApp(container);
const port = Number(process.env.API_PORT ?? 4000);

const server = app.listen(port, () => {
  // eslint-disable-next-line no-console
  console.log(`[api] clean-backend escuchando en http://127.0.0.1:${port}`);
});

container.closeOnSignals();
process.on('SIGTERM', () => server.close());
process.on('SIGINT', () => server.close());
