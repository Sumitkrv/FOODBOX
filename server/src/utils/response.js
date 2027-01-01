export function sendData(res, data, meta, message) {
  res.json({
    success: true,
    ...(message && { message }),
    data,
    ...(meta && { meta }),
    requestId: res.locals.requestId,
  });
}
