import { api, button, byId, formSubmit, link, matchPasswords, setStatus } from './app.js';

const burger = document.querySelector('.burger');
const nav = document.querySelector('.nav__list');
const actions = document.querySelector('.header__actions');
const login = byId('login');
const register = byId('register');
const feedback = byId('feedback');
let user = null;
let sessionError;
const initialSession = api('session').then(result => {
  user = result.user;
}).catch(error => {
  sessionError = error;
});

export async function currentUser() {
  await initialSession;
  return user;
}

export function promptLogin() {
  const dialog = byId('login-dialog');
  if (dialog && !dialog.open) dialog.showModal();
}

function menu(open) {
  burger.setAttribute('aria-expanded', String(open));
  burger.setAttribute('aria-label', open ? 'Закрыть меню' : 'Открыть меню');
  nav.classList.toggle('nav__list_active', open);
}

if (burger && nav) {
  burger.addEventListener('click', () => menu(burger.getAttribute('aria-expanded') !== 'true'));
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && burger.getAttribute('aria-expanded') === 'true') {
      menu(false);
      burger.focus();
    }
  });
  document.addEventListener('click', event => {
    if (!nav.contains(event.target) && !burger.contains(event.target)) menu(false);
  });
  nav.querySelectorAll('a').forEach(item => item.addEventListener('click', () => menu(false)));
}

document.querySelectorAll('[data-open]').forEach(control => control.addEventListener('click', () => {
  const dialog = byId(control.dataset.open);
  if (dialog && !dialog.open) dialog.showModal();
}));
document.querySelectorAll('[data-close]').forEach(control => control.addEventListener('click', () => control.closest('dialog').close()));

function renderAccount() {
  if (!actions) return;
  actions.querySelectorAll('[data-open="login-dialog"], [data-open="register-dialog"]').forEach(control => {
    control.hidden = Boolean(user);
  });
  actions.querySelectorAll('[data-account-action]').forEach(control => control.remove());
  if (!user) return;
  const account = link('Личный кабинет', 'account.html', 'button button_theme_yellow');
  const logout = button('Выйти', async () => {
    logout.disabled = true;
    try {
      await api('logout', 'POST');
      location.assign('/');
    } catch (error) {
      if (error.status === 401) location.assign('/');
      else alert(error.message);
    } finally {
      logout.disabled = false;
    }
  });
  const controls = [account, logout];
  if (user.role !== 'user') controls.splice(1, 0, link('Управление', 'admin.html', 'button button_theme_yellow'));
  for (const control of controls) {
    control.dataset.accountAction = '';
    actions.append(control);
  }
}

initialSession.then(() => {
  renderAccount();
  if (new URLSearchParams(location.search).has('login')) {
    if (!user) promptLogin();
    else location.replace('account.html');
  }
});

if (register) matchPasswords(register);
formSubmit(register, async fields => {
  await api('register', 'POST', { ...fields, terms: fields.terms === 'on' });
  register.reset();
  byId('register-dialog').close();
  login.elements.email.value = fields.email;
  promptLogin();
  setStatus(login.querySelector('[role=status]'), 'Регистрация завершена. Введите пароль для входа.');
});

formSubmit(login, async (fields, status) => {
  user = (await api('login', 'POST', { ...fields, remember: fields.remember === 'on' })).user;
  sessionError = null;
  login.reset();
  setStatus(status, '');
  byId('login-dialog').close();
  if (new URLSearchParams(location.search).has('login')) {
    location.replace('account.html');
    return;
  }
  renderAccount();
  document.dispatchEvent(new Event('vector:login'));
});

if (feedback) {
  const course = new URLSearchParams(location.search).get('course')?.slice(0, 100);
  if (course) {
    feedback.elements.subject.value = 'Запись на курс';
    feedback.elements.message.value = 'Хочу узнать о курсе: ' + course;
  }
  formSubmit(feedback, async (fields, status) => {
    if (!await currentUser()) {
      if (sessionError) throw sessionError;
      setStatus(status, 'Войдите, затем отправьте заполненное обращение.');
      promptLogin();
      return;
    }
    await api('feedback', 'POST', {
      ...fields,
      rating: fields.rating ? Number(fields.rating) : null,
      privacy: fields.privacy === 'on',
    });
    feedback.reset();
    setStatus(status, 'Обращение сохранено. Статус можно посмотреть в личном кабинете.');
  });
}

const slides = Array.from(document.querySelectorAll('[data-slide]'));
if (slides.length) {
  let index = 0;
  function slide(step) {
    slides[index].hidden = true;
    index = (index + step + slides.length) % slides.length;
    slides[index].hidden = false;
    byId('slide-position').textContent = `${index + 1} / ${slides.length}`;
  }
  byId('slide-prev').addEventListener('click', () => slide(-1));
  byId('slide-next').addEventListener('click', () => slide(1));
}
