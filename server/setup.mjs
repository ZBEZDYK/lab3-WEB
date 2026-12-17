import { randomBytes } from 'node:crypto';
import { get, run, transaction } from './database.mjs';
import { config } from './config.mjs';
import { hashPassword } from './auth.mjs';

if (process.argv.slice(2).some(argument => argument !== '--demo')) {
  console.error('Запуск: node server/setup.mjs [--demo]');
  process.exit(1);
}

const demo = process.argv.includes('--demo');
const accounts = [
  { role: 'admin', name: 'Администратор', email: 'admin@vector.test' },
  { role: 'moderator', name: 'Модератор', email: 'moderator@vector.test' },
  { role: 'user', name: 'Ученик', email: 'student@vector.test' },
];

console.log('База SQLite: ' + config.database);
for (const account of demo ? accounts : accounts.slice(0, 1)) {
  const exists = () => get('SELECT role FROM users WHERE email = ?', account.email)
    || (account.role === 'admin' && get("SELECT role FROM users WHERE role = 'admin'"));
  if (exists()) {
    console.log(`Учётная запись для роли ${account.role} уже существует.`);
    continue;
  }
  const password = randomBytes(15).toString('base64url');
  const hash = await hashPassword(password);
  const created = transaction(() => {
    if (exists()) return false;
    run('INSERT INTO users (role, name, email, password_hash) VALUES (?, ?, ?, ?)',
      account.role, account.name, account.email, hash);
    return true;
  });
  if (created) console.log(`${account.name} — ${account.email} / ${password}`);
}
