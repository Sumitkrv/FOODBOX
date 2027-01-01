import { AppError } from "../utils/app-error.js";

export function validate(source, schema) {
  return (req, res, next) => {
    const result = schema.safeParse(req[source]);
    if (!result.success) {
      const details = result.error.issues.map(({ path, message }) => ({
        field: [source, ...path].join("."),
        message,
      }));
      return next(new AppError(422, "VALIDATION_ERROR", "Check the request parameters.", details));
    }
    res.locals[source] = result.data;
    next();
  };
}
