import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const config = {
  host: '127.0.0.1',
  port: Number(process.env.VECTOR_PORT ?? 3000),
  database: process.env.VECTOR_DB
    ? resolve(process.env.VECTOR_DB)
    : fileURLToPath(new URL('../database/vector.sqlite', import.meta.url)),
  publicDir: fileURLToPath(new URL('../public/', import.meta.url)),
};
