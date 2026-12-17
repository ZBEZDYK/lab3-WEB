import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.mjs';

let connection;
try {
  mkdirSync(dirname(config.database), { recursive: true });
  connection = new DatabaseSync(config.database);
  connection.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  connection.function('fold', { deterministic: true }, value =>
    value.normalize('NFKC').toLocaleLowerCase('ru').replaceAll('ё', 'е'));
  transaction(() => {
    const version = connection.prepare('PRAGMA user_version').get().user_version;
    if (version > 2) throw new Error('Неподдерживаемая версия схемы: ' + version);
    if (version === 0) {
      for (const filename of ['schema.sql', 'catalog.sql']) {
        connection.exec(readFileSync(new URL('../database/' + filename, import.meta.url), 'utf8'));
      }
    }
    if (version < 2) {
      connection.exec(readFileSync(new URL('../database/course-reviews.sql', import.meta.url), 'utf8'));
      connection.exec('PRAGMA user_version = 2');
    }
  });
  connection.prepare('SELECT id FROM products LIMIT 1').get();
} catch (error) {
  connection?.close();
  throw new Error('Не удалось открыть базу «Вектор»: ' + config.database, { cause: error });
}

export const db = connection;
export const get = (sql, ...args) => db.prepare(sql).get(...args);
export const all = (sql, ...args) => db.prepare(sql).all(...args);
export const run = (sql, ...args) => db.prepare(sql).run(...args);

export function transaction(work) {
  connection.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    connection.exec('COMMIT');
    return result;
  } catch (error) {
    connection.exec('ROLLBACK');
    throw error;
  }
}
