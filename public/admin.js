import { currentUser } from './script.js';
import { api, button, byId, date, element, feedbackStatuses, formSubmit, list, money, reviewStatuses, roles, setStatus } from './app.js';

const status = byId('admin-status');
const editor = byId('product-editor');
const form = byId('product-form');
const sort = byId('course-sort');
const filter = byId('feedback-filter');
const reviewFilter = byId('review-filter');
const reviewNotice = byId('admin-review-status');
let reviewLoad = 0;
let editingId = null;

function option(value, label) {
  const node = element('option', label);
  node.value = value;
  return node;
}

function selector(values, current, label) {
  const select = element('select', '', 'form__input control');
  select.setAttribute('aria-label', label);
  select.append(...Object.entries(values).map(([value, name]) => option(value, name)));
  select.value = current;
  return select;
}

function row(title, details, controls) {
  const item = element('li');
  item.append(element('strong', title), element('p', details, 'record-message'), controls);
  return item;
}

function openEditor(item) {
  form.reset();
  editingId = item?.id ?? null;
  byId('editor-title').textContent = item ? 'Редактировать курс' : 'Добавить курс';
  setStatus(form.querySelector('[role=status]'), '');
  if (item) {
    for (const field of ['name', 'alias', 'category_id', 'short_description', 'description', 'price', 'duration_weeks']) {
      form.elements[field].value = item[field];
    }
    form.elements.available.checked = item.available === 1;
  }
  editor.showModal();
}

function action(label, work, extraClass, notice = status) {
  return button(label, async event => {
    const control = event.currentTarget;
    control.disabled = true;
    setStatus(notice, '');
    try {
      await work();
    } catch (error) {
      setStatus(notice, error.message, true);
      alert(error.message);
    } finally {
      control.disabled = false;
    }
  }, extraClass);
}

async function loadProducts() {
  const { items } = await api('admin/products?sort=' + sort.value);
  list(byId('admin-product-list'), items, item => {
    const controls = element('div', '', 'button-row');
    const remove = action('Удалить', async () => {
      if (!confirm('Удалить курс «' + item.name + '»?')) return;
      await api('admin/products/' + item.id, 'DELETE');
      await loadProducts();
      setStatus(status, 'Курс удалён.');
    }, 'button_theme_yellow');
    controls.append(button('Редактировать', () => openEditor(item)), remove);
    return row(item.name, [item.category, money(item.price), item.available ? 'В каталоге' : 'Скрыт'].join(' · '), controls);
  }, 'Курсов пока нет.');
}

async function loadUsers(actor) {
  const { items } = await api('admin/users');
  list(byId('admin-user-list'), items, item => {
    const controls = element('div', '', 'button-row');
    if (item.id === actor.id) {
      controls.append(element('span', roles[item.role] + ' · ваш аккаунт', 'notice'));
    } else {
      const select = selector(roles, item.role, 'Роль пользователя ' + item.name);
      controls.append(select, action('Сохранить роль', async () => {
        await api('admin/users/' + item.id, 'PATCH', { role: select.value });
        setStatus(status, 'Роль пользователя «' + item.name + '» обновлена.');
      }));
    }
    return row(item.name, item.email, controls);
  }, 'Пользователей пока нет.');
}

async function loadFeedback() {
  const { items } = await api('staff/feedback?status=' + filter.value);
  list(byId('admin-feedback-list'), items, item => {
    const controls = element('div', '', 'button-row');
    const select = selector(feedbackStatuses, item.status, 'Статус обращения «' + item.subject + '»');
    controls.append(select, action('Сохранить статус', async () => {
      await api('staff/feedback/' + item.id, 'PATCH', { status: select.value });
      await loadFeedback();
      setStatus(status, 'Статус обращения обновлён.');
    }));
    const node = row(item.subject, item.message, controls);
    node.append(element('small', [item.author, date(item.created_at), item.rating ? 'Оценка ' + item.rating + '/5' : '']
      .filter(Boolean).join(' · '), 'notice'));
    return node;
  }, 'Обращений с таким статусом пока нет.');
}

async function loadReviews() {
  const request = ++reviewLoad;
  const { items } = await api('staff/reviews?status=' + reviewFilter.value);
  if (request !== reviewLoad) return;
  list(byId('admin-review-list'), items, item => {
    const controls = element('div', '', 'button-row');
    const select = selector(reviewStatuses, item.status, 'Статус отзыва о курсе ' + item.course);
    controls.append(select, action('Сохранить статус отзыва', async () => {
      try {
        await api('staff/reviews/' + item.id, 'PATCH', { status: select.value, revision: item.revision });
      } catch (error) {
        if (error.status === 409) await loadReviews();
        throw error;
      }
      await loadReviews();
      setStatus(reviewNotice, 'Статус отзыва обновлён.');
    }, '', reviewNotice));
    const node = row(item.course, item.message, controls);
    node.append(element('small', [item.author, item.rating + '/5', date(item.updated_at)].join(' · '), 'notice'));
    return node;
  }, 'Отзывов с таким статусом пока нет.');
}

byId('add-course').addEventListener('click', () => openEditor());
sort.addEventListener('change', () => loadProducts().catch(error => setStatus(status, error.message, true)));
filter.addEventListener('change', () => loadFeedback().catch(error => setStatus(status, error.message, true)));
reviewFilter.addEventListener('change', () => {
  setStatus(reviewNotice, '');
  loadReviews().catch(error => setStatus(reviewNotice, error.message, true));
});
formSubmit(form, async fields => {
  const data = {
    ...fields,
    category_id: Number(fields.category_id),
    price: Number(fields.price),
    duration_weeks: Number(fields.duration_weeks),
    available: fields.available === 'on' ? 1 : 0,
  };
  await (editingId ? api('admin/products/' + editingId, 'PUT', data) : api('admin/products', 'POST', data));
  editor.close();
  setStatus(status, 'Курс сохранён.');
  await loadProducts();
});

async function load() {
  const user = await currentUser();
  if (!user) {
    location.replace('/?login=1');
    return;
  }
  const tasks = [loadFeedback(), loadReviews()];
  if (user.role === 'admin') {
    byId('admin-courses').hidden = false;
    byId('admin-accounts').hidden = false;
    tasks.push(loadProducts(), loadUsers(user), api('categories').then(({ items }) => {
      form.elements.category_id.replaceChildren(...items.map(item => option(item.id, item.name)));
    }));
  }
  await Promise.all(tasks);
  setStatus(status, '');
}

load().catch(error => setStatus(status, error.message, true));
