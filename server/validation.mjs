export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function text(value, label, min, max, trim = true) {
  const result = typeof value === 'string' ? (trim ? value.trim() : value) : null;
  if (result === null || result.length < min || result.length > max || result.includes('\0')) {
    throw new HttpError(400, `${label}: укажите от ${min} до ${max} символов.`);
  }
  return result;
}

export function email(value) {
  const result = text(value, 'Электронная почта', 3, 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result)) {
    throw new HttpError(400, 'Укажите корректный адрес электронной почты.');
  }
  return result;
}

export function passwordPair(value, confirmation) {
  const password = text(value, 'Пароль', 8, 128, false);
  if (password !== confirmation) throw new HttpError(400, 'Пароли должны совпадать.');
  return password;
}

export function integer(value, label, min, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new HttpError(400, `${label}: недопустимое значение.`);
  }
  return value;
}

export function choice(value, options, label) {
  if (!options.includes(value)) throw new HttpError(400, `${label}: недопустимое значение.`);
  return value;
}
