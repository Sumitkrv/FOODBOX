// `message` and `details` are sent to the client, and so is `current` when a caller sets it to the present state. `cause` is for the server log only.
export class AppError extends Error {
  constructor(status, code, message, details, cause) {
    super(message, { cause });
    this.name = "AppError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}
