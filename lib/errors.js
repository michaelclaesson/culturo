import { Problem } from '../public/translate.js';

// Something is wrong with what was sent. Shown to the person using the site.
export class InputError extends Problem {
  status = 400;
}

// Another reason why a request cannot be answered, such as a missing login.
export class HttpError extends Problem {
  constructor(status, key) {
    super(key);
    this.status = status;
  }
}

// A service cannot be used at all, such as when its key is wrong. There is no point in asking it again.
export class Fatal extends Problem {}
