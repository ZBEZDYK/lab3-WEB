import { all, get, run, transaction } from './database.mjs';
import { audit, createSession, hashPassword, readSession, sessionCookie, verifyPassword } from './auth.mjs';
import { choice, email, HttpError, integer, passwordPair, text } from './validation.mjs';

const profileFields = 'id, name, email, role, created_at, last_login';
const roles = ['user', 'moderator', 'admin'];
const feedbackStatuses = ['new', 'in_progress', 'resolved'];
const reviewStatuses = ['pending', 'published', 'rejected'];
const catalogSelect = `
  SELECT p.id, p.name, p.alias, p.short_description, p.description, p.price,
         p.duration_weeks, p.image, p.available, c.name AS category, c.id AS category_id,
         c.alias AS category_alias
  FROM products p JOIN categories c ON c.id = p.category_id
`;
const cartsSelect = catalogSelect + ' JOIN cart_items i ON i.product_id = p.id WHERE i.user_id = ? AND p.available = 1';
const moderationSelect = `
  SELECT f.id, f.subject, f.message, f.rating, f.status, f.created_at, u.name AS author
  FROM feedback f JOIN users u ON u.id = f.user_id
`;

const routes = new Map();
function route(method, path, access, handler) {
  routes.set(method + ' ' + path, { access, handler });
}

export function apiRoute(method, path) {
  const match = /\/([1-9]\d*)$/.exec(path);
  const found = routes.get(method + ' ' + (match ? path.slice(0, match.index) + '/:id' : path));
  if (!found) throw new HttpError(404, 'Такого запроса нет.');
  return { ...found, id: match ? integer(Number(match[1]), 'Номер', 1) : null };
}

export function authorize(access, session) {
  if (!access) return;
  if (!session) throw new HttpError(401, 'Войдите в личный кабинет.');
  if (access === 'admin' && session.role !== 'admin'
      || access === 'staff' && !['moderator', 'admin'].includes(session.role)) {
    throw new HttpError(403, 'У вашей роли нет доступа к этому действию.');
  }
}

function profile(id) {
  return get(`SELECT ${profileFields} FROM users WHERE id = ?`, id);
}

function uniqueEmail(address, ownId = 0) {
  if (get('SELECT id FROM users WHERE email = ? AND id <> ?', address, ownId)) {
    throw new HttpError(409, 'Пользователь с таким адресом уже существует.');
  }
}

function addHistory(session, field, value, max) {
  const items = JSON.parse(session[field]);
  const recent = [value, ...items.filter(item => item !== value)].slice(0, max);
  run(`UPDATE user_sessions SET ${field} = ? WHERE id = ?`, JSON.stringify(recent), session.session_id);
}

route('GET', '/api/health', null, () => {
  get('SELECT 1 AS connected FROM sqlite_schema LIMIT 1');
  return { database: 'ok' };
});

route('GET', '/api/session', null, ({ session }) => ({ user: session ? profile(session.id) : null }));

route('POST', '/api/register', null, async ({ body }) => {
  const name = text(body.name, 'Имя', 3, 80);
  const address = email(body.email);
  const password = passwordPair(body.password, body.confirm_password);
  if (body.terms !== true) throw new HttpError(400, 'Подтвердите согласие с условиями.');
  const hash = await hashPassword(password);
  return transaction(() => {
    uniqueEmail(address);
    const user = run('INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)', name, address, hash);
    audit(user.lastInsertRowid, 'register', '/');
    return { status: 201, user: profile(user.lastInsertRowid) };
  });
});

route('POST', '/api/login', null, async ({ body, request }) => {
  const user = get('SELECT id, password_hash FROM users WHERE email = ?', email(body.email));
  const password = text(body.password, 'Пароль', 1, 128, false);
  const valid = await verifyPassword(password, user?.password_hash);
  if (!user || !valid) throw new HttpError(401, 'Неверная электронная почта или пароль.');
  return transaction(() => {
    const current = get('SELECT password_hash FROM users WHERE id = ?', user.id);
    if (current?.password_hash !== user.password_hash) throw new HttpError(401, 'Войдите ещё раз.');
    const previous = readSession(request);
    if (previous) run('DELETE FROM user_sessions WHERE id = ?', previous.session_id);
    const cookie = createSession(request, user.id, body.remember === true);
    run("UPDATE users SET last_login = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?", user.id);
    audit(user.id, 'login', '/');
    return { cookie, user: profile(user.id) };
  });
});

route('POST', '/api/logout', 'user', ({ session }) => transaction(() => {
  run('DELETE FROM user_sessions WHERE id = ?', session.session_id);
  audit(session.id, 'logout', '/');
  return { cookie: sessionCookie(), ok: true };
}));

route('GET', '/api/profile', 'user', ({ session }) => {
  const ids = JSON.parse(session.last_viewed);
  const recent = ids.map(id => get(catalogSelect + ' WHERE p.id = ? AND p.available = 1', id)).filter(Boolean);
  return { user: profile(session.id), recent, searches: JSON.parse(session.search_history) };
});

route('PUT', '/api/profile', 'user', ({ body, session }) => {
  const name = text(body.name, 'Имя', 3, 80);
  const address = email(body.email);
  return transaction(() => {
    uniqueEmail(address, session.id);
    run('UPDATE users SET name = ?, email = ? WHERE id = ?', name, address, session.id);
    audit(session.id, 'update_profile', '/account.html');
    return { user: profile(session.id) };
  });
});

route('PUT', '/api/password', 'user', async ({ body, request, session }) => {
  const old = text(body.old_password, 'Текущий пароль', 1, 128, false);
  const next = passwordPair(body.password, body.confirm_password);
  const { password_hash: previous } = get('SELECT password_hash FROM users WHERE id = ?', session.id);
  if (!await verifyPassword(old, previous)) throw new HttpError(400, 'Текущий пароль указан неверно.');
  const nextHash = await hashPassword(next);
  return transaction(() => {
    const current = readSession(request);
    if (current?.session_id !== session.session_id ||
        !run('UPDATE users SET password_hash = ? WHERE id = ? AND password_hash = ?', nextHash, session.id, previous).changes) {
      throw new HttpError(401, 'Войдите ещё раз.');
    }
    run('DELETE FROM user_sessions WHERE user_id = ? AND id <> ?', session.id, session.session_id);
    audit(session.id, 'change_password', '/account.html');
    return { ok: true };
  });
});

route('GET', '/api/actions', 'user', ({ session }) => ({
  items: all('SELECT action, page, created_at FROM user_actions WHERE user_id = ? ORDER BY id DESC LIMIT 20', session.id),
}));

route('GET', '/api/feedback', 'user', ({ session }) => ({
  items: all('SELECT id, subject, message, rating, status, created_at FROM feedback WHERE user_id = ? ORDER BY id DESC', session.id),
}));

route('POST', '/api/feedback', 'user', ({ body, session }) => {
  const subject = text(body.subject, 'Тема', 2, 100);
  const message = text(body.message, 'Сообщение', 10, 2000);
  const rating = body.rating == null ? null : integer(body.rating, 'Оценка', 1, 5);
  if (body.privacy !== true) throw new HttpError(400, 'Подтвердите согласие на обработку данных.');
  return transaction(() => {
    const { lastInsertRowid: id } = run('INSERT INTO feedback (user_id, subject, message, rating) VALUES (?, ?, ?, ?)',
      session.id, subject, message, rating);
    audit(session.id, 'send_feedback', '/contacts.html');
    return { status: 201, id };
  });
});

route('GET', '/api/categories', null, () => ({ items: all('SELECT * FROM categories ORDER BY id') }));
route('GET', '/api/products', null, () => ({ items: all(catalogSelect + ' WHERE p.available = 1 ORDER BY c.id, p.id') }));
route('GET', '/api/products/:id', null, ({ id }) => {
  const item = get(catalogSelect + ' WHERE p.id = ? AND p.available = 1', id);
  if (!item) throw new HttpError(404, 'Курс не найден.');
  item.properties = all('SELECT property_name, property_value FROM product_properties WHERE product_id = ? ORDER BY id', id);
  item.images = all('SELECT image, title FROM product_images WHERE product_id = ? ORDER BY id', id);
  return { item };
});
route('POST', '/api/views/:id', 'user', ({ id, session }) => {
  requireAvailableCourse(id);
  addHistory(session, 'last_viewed', id, 5);
  return { ok: true };
});

function requireAvailableCourse(id) {
  if (!get('SELECT id FROM products WHERE id = ? AND available = 1', id)) {
    throw new HttpError(404, 'Курс не найден.');
  }
}

route('GET', '/api/reviews/:id', null, ({ id, session }) => {
  requireAvailableCourse(id);
  const items = all(`
    SELECT r.rating, r.message, r.updated_at, u.name AS author
    FROM course_reviews r JOIN users u ON u.id = r.user_id
    WHERE r.product_id = ? AND r.status = 'published'
    ORDER BY r.updated_at DESC, r.id DESC
  `, id);
  const own = session ? get(`
    SELECT rating, message, status
    FROM course_reviews WHERE product_id = ? AND user_id = ?
  `, id, session.id) : null;
  return { items, own: own ?? null };
});

route('PUT', '/api/reviews/:id', 'user', ({ body, id, session }) => {
  const rating = integer(body.rating, 'Оценка', 1, 5);
  const message = text(body.message, 'Отзыв', 10, 2000);
  return transaction(() => {
    requireAvailableCourse(id);
    const result = run(`
      INSERT INTO course_reviews (product_id, user_id, rating, message)
      VALUES (?, ?, ?, ?)
      ON CONFLICT (product_id, user_id) DO UPDATE SET
        rating = excluded.rating, message = excluded.message, status = 'pending',
        revision = course_reviews.revision + 1, updated_at = excluded.updated_at
      WHERE course_reviews.rating <> excluded.rating OR course_reviews.message <> excluded.message
    `, id, session.id, rating, message);
    if (result.changes) audit(session.id, 'save_review', '/courses.html');
    const own = get('SELECT rating, message, status FROM course_reviews WHERE product_id = ? AND user_id = ?', id, session.id);
    return { own };
  });
});

route('GET', '/api/search', null, ({ url }) => {
  const query = text(url.searchParams.get('q'), 'Поисковый запрос', 1, 100);
  const items = all(catalogSelect + `
    WHERE p.available = 1
      AND instr(fold(p.name || ' ' || p.short_description || ' ' || p.description), fold(?)) > 0
    ORDER BY c.id, p.id
  `, query);
  return { items };
});

route('POST', '/api/search-history', 'user', ({ body, session }) => {
  addHistory(session, 'search_history', text(body.query, 'Запрос', 1, 100), 10);
  return { ok: true };
});

route('GET', '/api/cart', 'user', ({ session }) => ({ items: all(cartsSelect + ' ORDER BY p.id', session.id) }));
route('PUT', '/api/cart/:id', 'user', ({ id, session }) => {
  const result = run(`
    INSERT OR IGNORE INTO cart_items (user_id, product_id)
    SELECT ?, id FROM products WHERE id = ? AND available = 1
  `, session.id, id);
  if (!result.changes && !get('SELECT id FROM products WHERE id = ? AND available = 1', id)) {
    throw new HttpError(404, 'Курс сейчас недоступен.');
  }
  return { ok: true };
});
route('DELETE', '/api/cart/:id', 'user', ({ id, session }) => {
  run('DELETE FROM cart_items WHERE user_id = ? AND product_id = ?', session.id, id);
  return { ok: true };
});

route('POST', '/api/orders', 'user', ({ session }) => transaction(() => {
  const items = all(cartsSelect, session.id);
  if (items.length === 0) throw new HttpError(409, 'Добавьте доступный курс в корзину.');
  const total = items.reduce((sum, item) => sum + item.price, 0);
  const { lastInsertRowid: id } = run('INSERT INTO orders (user_id, total) VALUES (?, ?)', session.id, total);
  for (const item of items) {
    run('INSERT INTO order_items (order_id, product_id, product_name, price) VALUES (?, ?, ?, ?)',
      id, item.id, item.name, item.price);
    run('DELETE FROM cart_items WHERE user_id = ? AND product_id = ?', session.id, item.id);
  }
  audit(session.id, 'place_order', '/courses.html');
  return { status: 201, id, total };
}));

route('GET', '/api/orders', 'user', ({ session }) => {
  const items = all('SELECT id, total, created_at FROM orders WHERE user_id = ? ORDER BY id DESC LIMIT 50', session.id);
  for (const order of items) {
    order.courses = all('SELECT product_name, price FROM order_items WHERE order_id = ? ORDER BY id', order.id);
  }
  return { items };
});

route('GET', '/api/staff/feedback', 'staff', ({ url }) => {
  const status = url.searchParams.get('status') || '';
  if (status) choice(status, feedbackStatuses, 'Статус');
  return { items: all(moderationSelect + " WHERE (? = '' OR f.status = ?) ORDER BY f.id DESC", status, status) };
});

route('PATCH', '/api/staff/feedback/:id', 'staff', ({ body, id, session }) => transaction(() => {
  const status = choice(body.status, feedbackStatuses, 'Статус');
  if (!run('UPDATE feedback SET status = ? WHERE id = ?', status, id).changes) {
    throw new HttpError(404, 'Обращение не найдено.');
  }
  audit(session.id, 'moderate_feedback', '/admin.html');
  return { ok: true };
}));

route('GET', '/api/staff/reviews', 'staff', ({ url }) => {
  const status = url.searchParams.get('status') || '';
  if (status) choice(status, reviewStatuses, 'Статус');
  return { items: all(`
    SELECT r.id, r.rating, r.message, r.status, r.revision, r.updated_at,
           u.name AS author, p.name AS course
    FROM course_reviews r
    JOIN users u ON u.id = r.user_id
    JOIN products p ON p.id = r.product_id
    WHERE (? = '' OR r.status = ?)
    ORDER BY r.updated_at DESC, r.id DESC
  `, status, status) };
});

route('PATCH', '/api/staff/reviews/:id', 'staff', ({ body, id, session }) => {
  const status = choice(body.status, reviewStatuses, 'Статус');
  const revision = integer(body.revision, 'Версия отзыва', 1);
  return transaction(() => {
    const review = get('SELECT status, revision FROM course_reviews WHERE id = ?', id);
    if (!review) throw new HttpError(404, 'Отзыв не найден.');
    if (review.revision !== revision) throw new HttpError(409, 'Отзыв изменился. Обновите список перед проверкой.');
    if (review.status !== status) {
      run('UPDATE course_reviews SET status = ?, revision = revision + 1 WHERE id = ?', status, id);
      audit(session.id, 'moderate_review', '/admin.html');
    }
    return { ok: true };
  });
});

const productSorts = new Map([
  ['recent', 'p.id DESC'],
  ['name', 'fold(p.name), p.id'],
  ['price_asc', 'p.price ASC, p.id'],
  ['price_desc', 'p.price DESC, p.id'],
]);

route('GET', '/api/admin/products', 'admin', ({ url }) => {
  const order = productSorts.get(url.searchParams.get('sort') || 'recent');
  if (!order) throw new HttpError(400, 'Неизвестный порядок сортировки.');
  return { items: all(catalogSelect + ' ORDER BY ' + order) };
});

function saveProduct(body, session, id) {
  const name = text(body.name, 'Название', 2, 100);
  const alias = text(body.alias, 'Адрес курса', 2, 80);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(alias)) {
    throw new HttpError(400, 'Адрес курса состоит из строчных латинских букв, цифр и дефисов.');
  }
  const short = text(body.short_description, 'Краткое описание', 5, 200);
  const description = text(body.description, 'Описание', 5, 2000);
  const price = integer(body.price, 'Цена', 0, 10000000);
  const weeks = integer(body.duration_weeks, 'Длительность', 1, 104);
  const categoryId = integer(body.category_id, 'Категория', 1);
  const available = choice(body.available, [0, 1], 'Доступность');
  return transaction(() => {
    const category = get('SELECT alias FROM categories WHERE id = ?', categoryId);
    if (!category) throw new HttpError(400, 'Категория не найдена.');
    if (get('SELECT id FROM products WHERE alias = ? AND id <> ?', alias, id ?? 0)) {
      throw new HttpError(409, 'Такой адрес курса уже занят.');
    }
    const fields = [categoryId, name, alias, short, description, price, weeks, category.alias, available];
    if (id === null) {
      id = run(`INSERT INTO products
        (category_id, name, alias, short_description, description, price, duration_weeks, image, available, manufacturer_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`, ...fields).lastInsertRowid;
      run("INSERT INTO product_properties (product_id, property_name, property_value) VALUES (?, 'Формат', 'Онлайн')", id);
      audit(session.id, 'create_product', '/admin.html');
    } else {
      const old = get('SELECT image FROM products WHERE id = ?', id);
      if (!old) throw new HttpError(404, 'Курс не найден.');
      run(`UPDATE products SET category_id = ?, name = ?, alias = ?, short_description = ?, description = ?,
        price = ?, duration_weeks = ?, image = ?, available = ? WHERE id = ?`, ...fields, id);
      run('DELETE FROM product_images WHERE product_id = ? AND image = ?', id, old.image);
      audit(session.id, 'update_product', '/admin.html');
    }
    run('INSERT OR IGNORE INTO product_images (product_id, image, title) VALUES (?, ?, ?)', id, category.alias, name);
    return { id };
  });
}

route('POST', '/api/admin/products', 'admin', ({ body, session }) => ({
  status: 201, ...saveProduct(body, session, null),
}));
route('PUT', '/api/admin/products/:id', 'admin', ({ body, id, session }) => saveProduct(body, session, id));
route('DELETE', '/api/admin/products/:id', 'admin', ({ id, session }) => transaction(() => {
  if (!run('DELETE FROM products WHERE id = ?', id).changes) throw new HttpError(404, 'Курс не найден.');
  audit(session.id, 'delete_product', '/admin.html');
  return { ok: true };
}));

route('GET', '/api/admin/users', 'admin', () => ({ items: all(`SELECT ${profileFields} FROM users ORDER BY id`) }));
route('PATCH', '/api/admin/users/:id', 'admin', ({ body, id, session }) => transaction(() => {
  const role = choice(body.role, roles, 'Роль');
  const user = profile(id);
  if (!user) throw new HttpError(404, 'Пользователь не найден.');
  if (id === session.id && role !== user.role) throw new HttpError(409, 'Свою роль нельзя изменить из этой сессии.');
  run('UPDATE users SET role = ? WHERE id = ?', role, id);
  audit(session.id, 'change_role', '/admin.html');
  return { user: profile(id) };
}));
