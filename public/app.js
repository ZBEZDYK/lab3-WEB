export const byId = id => document.getElementById(id);
export const roles = { user: 'Ученик', moderator: 'Модератор', admin: 'Администратор' };
export const feedbackStatuses = { new: 'Новое', in_progress: 'В работе', resolved: 'Закрыто' };
export const reviewStatuses = { pending: 'На модерации', published: 'Опубликован', rejected: 'Отклонён' };
const currency = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', maximumFractionDigits: 0 });
const time = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short' });
export const money = value => currency.format(value);
export const date = value => value ? time.format(new Date(value)) : '—';

export async function api(path, method = 'GET', body = {}) {
  const options = method === 'GET' ? {} : {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
  let response;
  try {
    response = await fetch('/api/' + path, options);
  } catch {
    throw new Error('Сервер недоступен. Проверьте запуск «Вектора».');
  }
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error);
    error.status = response.status;
    throw error;
  }
  return data;
}

export function element(tag, value = '', className = '') {
  const node = document.createElement(tag);
  node.textContent = value;
  if (className) node.className = className;
  return node;
}

export function link(label, href, className = '') {
  const node = element('a', label, className);
  node.href = href;
  return node;
}

export function button(label, work, extraClass = '') {
  const control = element('button', label, 'button' + (extraClass ? ' ' + extraClass : ''));
  control.type = 'button';
  control.addEventListener('click', work);
  return control;
}

export function setStatus(node, message, error = false) {
  node.textContent = message;
  node.classList.toggle('form__status_error', error);
}

export function formSubmit(form, work) {
  if (!form) return;
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const submit = form.querySelector('[type=submit]');
    const status = form.querySelector('[role=status]');
    if (submit.disabled) return;
    submit.disabled = true;
    submit.classList.add('button_loading');
    setStatus(status, '');
    try {
      await work(Object.fromEntries(new FormData(form)), status);
    } catch (error) {
      setStatus(status, error.message, true);
    } finally {
      submit.disabled = false;
      submit.classList.remove('button_loading');
    }
  });
}

export function matchPasswords(form) {
  const password = form.elements.password;
  const confirm = form.elements.confirm_password;
  const match = () => confirm.setCustomValidity(password.value === confirm.value ? '' : 'Пароли должны совпадать.');
  password.addEventListener('input', match);
  confirm.addEventListener('input', match);
  form.addEventListener('reset', () => confirm.setCustomValidity(''));
}

export function list(target, items, render, empty) {
  target.replaceChildren(...(items.length ? items.map(render) : [element('li', empty, 'notice')]));
}
