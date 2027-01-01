import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import PDFDocument from "pdfkit";
import { Invoice, Payment, Refund, User } from "../models/index.js";
import { AppError } from "../utils/app-error.js";
import { availableDocument, documentLabels, masked } from "./payment-reads.js";

/*
 * PDF documents of an order, drawn from the stored snapshots and payment records, never from the current
 * catalogue. They are a receipt or a summary. Neither is a tax invoice: FOODBOX has no verified tax
 * details or invoice numbering of the business, and invents none.
 */

const require = createRequire(import.meta.url);
// Noto Sans has the rupee sign and Devanagari, so names and addresses print as they were typed.
const font = (weight) => require.resolve(`@expo-google-fonts/noto-sans/${weight}/NotoSans_${weight}.ttf`);
const fonts = { regular: font("400Regular"), bold: font("700Bold") };
const ink = "#1f2937", muted = "#6b7280", accent = "#FF6B35", line = "#e5e7eb";

const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
const amount = (minor) => money.format(minor / 100);
const day = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" });
const moment = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
const statusNames = {
  pending_collection: "Not yet collected", pending: "Not yet collected", captured: "Paid", collected: "Cash received",
  refund_pending: "Refund being processed", partially_refunded: "Partly refunded", refunded: "Refunded",
  reconciliation_required: "Being checked", cancelled: "Cancelled",
};
const instrumentNames = { upi: "UPI", card: "Card", netbanking: "Net banking", wallet: "Wallet", emi: "EMI", other: "Other" };

/** The number and date are chosen the first time and kept. */
async function issued(order, kind) {
  const number = `${kind === "payment_receipt" ? "RCP" : "SUM"}-${randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase()}`;
  const upsert = () => Invoice.findOneAndUpdate({ order: order._id, kind }, { $setOnInsert: { order: order._id, kind, number, issuedAt: new Date() } }, { upsert: true, returnDocument: "after" }).lean();
  return upsert().catch((error) => {
    if (error.code !== 11000) throw error;
    return upsert();
  });
}

function draw(doc, { order, payment, refunds, record, customer, kind }) {
  const left = doc.page.margins.left, right = doc.page.width - doc.page.margins.right, width = right - left;
  const text = (value, x, y, options = {}) => {
    // Without ligatures, text that is searched or copied keeps every letter.
    doc.font(options.bold ? fonts.bold : fonts.regular).fontSize(options.size ?? 9.5).fillColor(options.color ?? ink).text(value, x, y, { ...options, features: { liga: false } });
    return doc.y;
  };
  const rule = (y) => doc.moveTo(left, y).lineTo(right, y).strokeColor(line).lineWidth(1).stroke();
  /** Starts a new page when the next block does not fit. */
  const room = (height) => { if (doc.y + height > doc.page.height - doc.page.margins.bottom - 40) doc.addPage(); };

  text("FOODBOX", left, 48, { bold: true, size: 22, color: accent });
  text(documentLabels[kind], left, 52, { bold: true, size: 14, width, align: "right" });
  text("Not a tax invoice", left, 70, { color: muted, width, align: "right" });
  rule(94);

  const half = width / 2 - 8;
  let y = 108;
  const facts = [
    ["Document", record.number], ["Issued", day.format(record.issuedAt)], ["Order", order.orderNumber], ["Ordered", `${moment.format(order.createdAt)} IST`],
    ["Payment", payment.method === "cod" ? "Cash on delivery" : `Online${payment.instrument ? ` · ${instrumentNames[payment.instrument]}` : ""}`],
    ["Status", statusNames[payment.status] ?? "Not paid"],
    ...(payment.capturedAt ? [[payment.method === "cod" ? "Cash received" : "Verified", `${moment.format(payment.capturedAt)} IST`]] : []),
    ...(payment.providerPaymentId ? [["Reference", masked(payment.providerPaymentId)]] : []),
  ];
  let factY = y;
  for (const [label, value] of facts) {
    text(label, left, factY, { color: muted, width: 76 });
    factY = text(value, left + 80, factY, { width: half - 80 }) + 3;
  }
  const { address } = order, billX = left + half + 16;
  let billY = text("Billed and delivered to", billX, y, { color: muted, width: half }) + 3;
  const lines = [
    address.recipientName, customer?.name && customer.name !== address.recipientName ? `Account: ${customer.name}` : null, address.phone,
    [address.building, address.line1].filter(Boolean).join(", "), address.line2, address.locality, address.landmark,
    `${address.city}, ${address.state} ${address.postalCode}`,
    order.delivery && `Delivery window: ${order.delivery.label}`,
  ];
  for (const value of lines.filter(Boolean)) billY = text(value, billX, billY, { width: half }) + 1;

  doc.y = Math.max(factY, billY) + 16;
  const columns = [{ x: left, w: width - 200 }, { x: right - 195, w: 40 }, { x: right - 150, w: 70 }, { x: right - 75, w: 75 }];
  const cells = (values, options = {}) => {
    const top = doc.y;
    const bottom = Math.max(...values.map((value, index) => text(value, columns[index].x, top, { ...options, width: columns[index].w, align: index ? "right" : "left" })));
    doc.y = bottom;
  };
  rule(doc.y);
  doc.y += 6;
  cells(["Meal kit", "Qty", "Each", "Amount"], { bold: true });
  doc.y += 4;
  rule(doc.y);
  doc.y += 6;
  for (const item of order.items) {
    room(40 + item.addOns.length * 14);
    const each = item.lineAmountMinor / item.quantity;
    cells([`${item.name} (${item.servings} servings)`, String(item.quantity), amount(each), amount(item.lineAmountMinor)]);
    const notes = [
      ...item.addOns.map(({ name, unitAmountMinor, quantity = 1 }) => `Includes ${quantity > 1 ? `${quantity} × ` : ""}${name} (${amount(unitAmountMinor * quantity)} per kit)`),
      ...(item.discountMinor ? [`Discount on this line: −${amount(item.discountMinor)}`] : []),
      ...(item.taxMinor ? [`Tax on this line: ${amount(item.taxMinor)}`] : []),
    ];
    for (const note of notes) doc.y = text(note, left + 10, doc.y + 1, { color: muted, size: 8.5, width: columns[0].w - 10 });
    doc.y += 8;
  }
  rule(doc.y);
  doc.y += 8;

  const { pricing } = order;
  const total = (label, value, options = {}) => {
    const top = doc.y;
    const labelEnd = text(label, right - 260, top, { ...options, width: 130 });
    doc.y = Math.max(labelEnd, text(value, right - 130, top, { ...options, width: 130, align: "right" })) + 3;
  };
  room(160);
  total("Subtotal", amount(pricing.subtotalMinor));
  if (pricing.discountMinor) total(`Discount${pricing.couponCode ? ` (${pricing.couponCode})` : ""}`, `−${amount(pricing.discountMinor)}`);
  total("Delivery", amount(pricing.deliveryMinor));
  if (pricing.taxMode !== "inclusive") total("Tax", amount(pricing.taxMinor));
  total("Order total", amount(pricing.totalMinor), { bold: true, size: 11 });
  if (pricing.taxMode === "inclusive") total("Tax", Number.isInteger(pricing.includedTaxMinor) ? `${amount(pricing.includedTaxMinor)}, included` : "Included in the prices");
  if (payment.capturedMinor) total(payment.method === "cod" ? "Cash received" : "Paid and verified", amount(payment.capturedMinor), { bold: true });
  else total("Still to be paid", amount(payment.amountMinor), { bold: true });

  if (refunds.length) {
    room(40 + refunds.length * 16);
    doc.y = text("Refunds", left, doc.y + 12, { bold: true }) + 4;
    for (const refund of refunds) total(`Refunded on ${day.format(refund.processedAt)}`, `−${amount(refund.amountMinor)}`);
    total("Paid after refunds", amount(payment.capturedMinor - refunds.reduce((sum, { amountMinor }) => sum + amountMinor, 0)), { bold: true });
  }

  room(60);
  const closing = kind === "payment_receipt"
    ? "This receipt confirms the money shown above. It is not a tax invoice."
    : "This is a summary of an order that is not paid yet. It is not proof of payment and not a tax invoice.";
  doc.y += 18;
  text(closing, left, doc.y, { color: muted, width });
  if (order.status === "cancelled") text("This order was cancelled.", left, doc.y + 2, { color: muted, width });
}

/** The document of an order as a PDF, or DOCUMENT_NOT_AVAILABLE. */
export async function orderDocument(order) {
  const payment = await Payment.findOne({ order: order._id }).sort({ attemptNumber: -1 }).lean();
  const kind = availableDocument(order, payment);
  if (!kind) throw new AppError(409, "DOCUMENT_NOT_AVAILABLE", "There is no document for this order yet. A receipt is available after the payment is received.");
  const [record, customer] = [await issued(order, kind), await User.findById(order.user).select("name").lean()];
  const refunds = await Refund.find({ payment: payment._id, status: "processed", attempt: { $exists: false } }).sort({ processedAt: 1 }).lean();

  const doc = new PDFDocument({ size: "A4", margin: 48, info: { Title: `${documentLabels[kind]} ${record.number}`, Author: "FOODBOX", CreationDate: record.issuedAt } });
  const chunks = [];
  const done = new Promise((resolve, reject) => {
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  draw(doc, { order, payment, refunds, record, customer, kind });
  doc.end();
  return { pdf: await done, filename: `FOODBOX-${kind.replace("_", "-")}-${order.orderNumber}.pdf` };
}
