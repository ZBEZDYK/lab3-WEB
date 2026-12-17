import './script.js';
import { api, byId, date, element, feedbackStatuses, formSubmit, list, matchPasswords, money, roles, setStatus } from './app.js';

const profile = byId('profile-form');
const password = byId('password-form');
const status = byId('account-status');
const actions = {
  register: 'Регистрация', login: 'Вход', logout: 'Выход',
  update_profile: 'Сохранение профиля', change_password: 'Смена пароля',
  send_feedback: 'Отправка обращения', place_order: 'Оформление заявки',
  save_review: 'Сохранение отзыва о курсе', moderate_review: 'Модерация отзыва о курсе',
  moderate_feedback: 'Обработка обращения', change_role: 'Изменение роли пользователя',
  create_product: 'Добавление курса', update_product: 'Редактирование курса', delete_product: 'Удаление курса',
};

function showProfile(user) {
  profile.elements.name.value = user.name;
  profile.elements.email.value = user.email;
  byId('profile-role').textContent = 'Роль · ' + roles[user.role];
  byId('profile-last-login').textContent = 'Последний вход · ' + date(user.last_login);
}

function record(title, detail, note) {
  const item = element('li');
  item.append(element('strong', title));
  if (detail) item.append(element('p', detail, 'record-message'));
  if (note) item.append(element('small', note, 'notice'));
  return item;
}

async function loadActions() {
  const { items } = await api('actions');
  list(byId('account-actions'), items, item => record(actions[item.action] ?? item.action, '', date(item.created_at)),
    'История пока пуста.');
}

formSubmit(profile, async (fields, message) => {
  showProfile((await api('profile', 'PUT', fields)).user);
  setStatus(message, 'Профиль сохранён.');
  await loadActions();
});

matchPasswords(password);
formSubmit(password, async (fields, message) => {
  await api('password', 'PUT', fields);
  password.reset();
  setStatus(message, 'Пароль изменён.');
  await loadActions();
});

async function load() {
  const [data, feedback, orders] = await Promise.all([api('profile'), api('feedback'), api('orders'), loadActions()]);
  showProfile(data.user);
  list(byId('account-recent'), data.recent, item => record(item.name), 'Вы ещё не открывали карточки курсов.');
  list(byId('account-searches'), data.searches, query => record(query), 'Вы ещё ничего не искали.');
  list(byId('account-feedback'), feedback.items, item => record(item.subject, item.message,
    [feedbackStatuses[item.status], item.rating ? 'Оценка ' + item.rating + '/5' : '', date(item.created_at)].filter(Boolean).join(' · ')),
  'У вас пока нет обращений.');
  list(byId('account-orders'), orders.items, item => record('Заявка №' + item.id,
    item.courses.map(course => course.product_name).join(', '), money(item.total) + ' · ' + date(item.created_at)),
  'У вас пока нет заявок.');
  byId('account-content').hidden = false;
  setStatus(status, '');
}

load().catch(error => {
  if (error.status === 401) location.replace('/?login=1');
  else setStatus(status, error.message, true);
});
