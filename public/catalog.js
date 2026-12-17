import { api, button, byId, date, element, formSubmit, link, list, money, reviewStatuses, setStatus } from './app.js';
import { currentUser, promptLogin } from './script.js';

const search = byId('course-search');
const notice = byId('catalog-status');
const cart = byId('cart-dialog');
const cartNotice = byId('cart-status');
const order = byId('order-button');
const details = byId('course-dialog');
const reviewSection = byId('course-reviews');
const reviewForm = byId('review-form');
const reviewLogin = byId('review-login');
const guestKey = 'vector.guestCart';
let catalog = [];
let categories = [];
let cartItems = [];
let cartRequest = Promise.resolve();
let searchRequest = 0;
let fallbackCart = [];
let openCourse;

function image(item) {
  const illustration = element('img', '', 'card__image');
  illustration.src = 'img/' + (['code', 'design', 'language'].includes(item.image) ? item.image : 'code') + '.svg';
  illustration.alt = '';
  illustration.loading = 'lazy';
  illustration.width = 600;
  illustration.height = 400;
  return illustration;
}

function guestIds() {
  try {
    const ids = JSON.parse(localStorage.getItem(guestKey) || '[]');
    return Array.isArray(ids) ? [...new Set(ids.filter(id => Number.isSafeInteger(id) && id > 0))] : [];
  } catch {
    return fallbackCart;
  }
}

function saveGuest(ids) {
  fallbackCart = ids;
  try { localStorage.setItem(guestKey, JSON.stringify(ids)); } catch {}
}

function queueCart(work) {
  cartRequest = cartRequest.then(work).catch(error => setStatus(cartNotice, error.message, true));
  return cartRequest;
}

async function updateCart() {
  const user = await currentUser();
  if (user) {
    const ids = guestIds();
    for (const id of ids) {
      try {
        await api('cart/' + id, 'PUT');
      } catch (error) {
        if (error.status !== 404) throw error;
      }
    }
    if (ids.length) saveGuest([]);
    cartItems = (await api('cart')).items;
  } else {
    const ids = guestIds();
    cartItems = catalog.filter(item => ids.includes(item.id));
  }
  renderCart(Boolean(user));
}

function renderCart(signedIn) {
  byId('cart-count').textContent = cartItems.length;
  byId('cart-total').textContent = 'Итого ' + money(cartItems.reduce((sum, item) => sum + item.price, 0));
  order.disabled = cartItems.length === 0;
  order.textContent = signedIn ? 'Оформить заявку' : 'Войти для оформления';
  const rows = cartItems.map(item => {
    const row = element('div', '', 'cart-row');
    const remove = button('Удалить', () => queueCart(async () => {
      setStatus(cartNotice, '');
      if (await currentUser()) await api('cart/' + item.id, 'DELETE');
      else saveGuest(guestIds().filter(id => id !== item.id));
      await updateCart();
    }), 'button_theme_yellow');
    remove.setAttribute('aria-label', 'Удалить курс «' + item.name + '»');
    row.append(element('strong', item.name), element('span', money(item.price)), remove);
    return row;
  });
  byId('cart-items').replaceChildren(...(rows.length ? rows : [element('p', 'Корзина пуста.')]));
}

function addCourse(item) {
  queueCart(async () => {
    if (await currentUser()) await api('cart/' + item.id, 'PUT');
    else saveGuest([...new Set([...guestIds(), item.id])]);
    await updateCart();
    setStatus(cartNotice, 'Курс в корзине.');
  });
  if (details.open) details.close();
  if (!cart.open) cart.showModal();
}

function courseIsOpen(course) {
  return openCourse === course && details.open;
}

function showOwnReview(own) {
  byId('review-editor-heading').textContent = own ? 'Ваш отзыв' : 'Написать отзыв';
  byId('own-review-status').textContent = own ? 'Статус · ' + reviewStatuses[own.status] : '';
  reviewForm.elements.rating.value = own?.rating ?? '';
  reviewForm.elements.message.value = own?.message ?? '';
}

async function loadReviews(course) {
  const status = byId('review-list-status');
  const request = ++course.reviewRequests;
  const current = () => courseIsOpen(course) && course.reviewRequests === request;
  setStatus(status, 'Загружаем отзывы…');
  try {
    const user = await currentUser();
    const { items, own } = await api('reviews/' + course.id);
    if (!current()) return;
    list(byId('course-review-list'), items, item => {
      const row = element('li');
      row.append(element('strong', item.author + ' · ' + item.rating + '/5'),
        element('p', item.message, 'record-message'),
        element('small', date(item.updated_at), 'notice'));
      return row;
    }, 'Пока нет опубликованных отзывов.');
    reviewLogin.hidden = Boolean(user);
    byId('review-editor').hidden = !user;
    showOwnReview(own);
    setStatus(status, '');
  } catch (error) {
    if (current()) setStatus(status, error.message, true);
  }
}

formSubmit(reviewForm, async (fields, status) => {
  const course = openCourse;
  try {
    const { own } = await api('reviews/' + course.id, 'PUT', {
      rating: Number(fields.rating),
      message: fields.message,
    });
    if (!courseIsOpen(course)) return;
    showOwnReview(own);
    const sent = own.status === 'pending' ? 'Отзыв сохранён и ожидает модерации.' : 'Текст и оценка остались прежними.';
    setStatus(status, sent);
    await loadReviews(course);
  } catch (error) {
    if (courseIsOpen(course)) {
      setStatus(status, error.message, true);
      if (error.status === 401) promptLogin();
    }
  }
});

reviewLogin.addEventListener('click', promptLogin);
document.addEventListener('vector:login', () => {
  if (openCourse?.loaded && details.open) loadReviews(openCourse);
});

async function showCourse(id, focusReviews = false) {
  const course = { id, loaded: false, reviewRequests: 0 };
  openCourse = course;
  const content = byId('course-details');
  byId('course-title').textContent = 'О курсе';
  content.replaceChildren(element('p', 'Загружаем…'));
  reviewSection.hidden = true;
  byId('course-review-list').replaceChildren();
  byId('review-editor').hidden = true;
  reviewLogin.hidden = true;
  setStatus(reviewForm.querySelector('[role=status]'), '');
  details.showModal();
  try {
    const { item } = await api('products/' + id);
    if (!courseIsOpen(course)) return;
    byId('course-title').textContent = item.name;
    content.replaceChildren(
      image(item), element('p', item.description),
      element('p', item.duration_weeks + ' нед. · ' + money(item.price)),
      ...item.properties.map(property => element('p', property.property_name + ' · ' + property.property_value)),
      button('В корзину', () => addCourse(item)),
    );
    course.loaded = true;
    reviewSection.hidden = false;
    loadReviews(course);
    if (focusReviews) {
      const heading = byId('review-heading');
      heading.focus({ preventScroll: true });
      heading.scrollIntoView({ block: 'start' });
    }
    if (await currentUser()) await api('views/' + id, 'POST');
  } catch (error) {
    if (courseIsOpen(course)) content.append(element('p', error.message, 'form__status_error'));
  }
}

function courseCard(item) {
  const card = element('article', '', 'card');
  const controls = element('div', '', 'button-row');
  controls.append(button('Подробнее', () => showCourse(item.id)),
    button('В корзину', () => addCourse(item), 'button_theme_yellow'));
  const links = element('div', '', 'card-links');
  const reviews = button('Отзывы', () => showCourse(item.id, true), 'button_text');
  reviews.setAttribute('aria-label', 'Отзывы о курсе «' + item.name + '»');
  links.append(reviews, link('Задать вопрос', 'contacts.html?course=' + encodeURIComponent(item.name) + '#feedback', 'card__link'));
  card.append(image(item), element('h4', item.name), element('p', item.short_description),
    element('p', money(item.price), 'card__price'), controls, links);
  return card;
}

function render(items, query = '') {
  const navigation = byId('category-navigation');
  const wrapper = byId('course-list');
  navigation.replaceChildren();
  wrapper.replaceChildren();
  for (const category of categories) {
    const courses = items.filter(item => item.category_id === category.id);
    if (!courses.length) continue;
    const section = element('section', '', 'catalog-group');
    section.id = category.alias;
    const grid = element('div', '', 'cards');
    grid.append(...courses.map(courseCard));
    section.append(element('h3', category.name), grid);
    navigation.append(link(category.name, '#' + category.alias));
    wrapper.append(section);
  }
  setStatus(notice, query ? `По запросу «${query}» найдено курсов: ${items.length}`
    : items.length ? '' : 'Доступных курсов пока нет.');
}

search.addEventListener('submit', async event => {
  event.preventDefault();
  const query = search.elements.q.value.trim();
  if (!query) {
    setStatus(notice, 'Введите поисковый запрос.', true);
    return;
  }
  const request = ++searchRequest;
  try {
    const { items } = await api('search?q=' + encodeURIComponent(query));
    if (request !== searchRequest) return;
    render(items, query);
    if (await currentUser()) await api('search-history', 'POST', { query });
  } catch (error) {
    if (request === searchRequest) setStatus(notice, error.message, true);
  }
});

byId('reset-search').addEventListener('click', () => {
  searchRequest += 1;
  search.reset();
  render(catalog);
});

document.querySelector('[data-open="cart-dialog"]').addEventListener('click', () => queueCart(updateCart));
document.addEventListener('vector:login', () => queueCart(updateCart));
order.addEventListener('click', async () => {
  if (!await currentUser()) {
    cart.close();
    promptLogin();
    return;
  }
  order.disabled = true;
  await queueCart(async () => {
    try {
      const { id } = await api('orders', 'POST');
      await updateCart();
      setStatus(cartNotice, 'Заявка №' + id + ' оформлена. Она доступна в личном кабинете.');
    } finally {
      order.disabled = cartItems.length === 0;
    }
  });
});

async function load() {
  const [products, groups] = await Promise.all([api('products'), api('categories')]);
  catalog = products.items;
  categories = groups.items;
  const rows = catalog.map(item => {
    const row = element('tr');
    const name = element('th', item.name);
    name.scope = 'row';
    row.append(name, element('td', item.duration_weeks + ' нед.'), element('td', money(item.price)));
    return row;
  });
  byId('schedule-body').replaceChildren(...rows);
  render(catalog);
  const anchor = byId(location.hash.slice(1));
  if (anchor && anchor.classList.contains('catalog-group')) anchor.scrollIntoView();
  await queueCart(updateCart);
}

load().catch(error => setStatus(notice, error.message, true));
