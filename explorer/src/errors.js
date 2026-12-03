// Errors that carry a status code and a message that is safe to show to a visitor.
// Anything else that reaches the HTTP layer is logged and replaced by a generic message.

export class HttpError extends Error {
  constructor(status, publicMessage, { retryAfterSeconds } = {}) {
    super(publicMessage);
    this.status = status;
    this.publicMessage = publicMessage;
    if (retryAfterSeconds !== undefined) this.retryAfterSeconds = retryAfterSeconds;
  }
}

export const badRequest = (msg) => new HttpError(400, msg);
export const notFound = (msg = 'Not found.') => new HttpError(404, msg);
export const busy = (msg = 'The explorer is busy. Please try again in a moment.') => new HttpError(503, msg);
