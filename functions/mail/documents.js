"use strict";
const C = require("../accounting/centers"),
  M = require("../accounting/model"),
  F = require("../business/finance");
const { hash, id, local, email, template } = require("./model");
const root = (db, uid) => db.collection("businesses").doc(uid);
async function rows(db, uid, type, books = false) {
  const r = await (
    books ? db.collection("accountingBooks").doc(uid) : root(db, uid)
  )
    .collection(type)
    .get();
  return r.docs.map((d) => ({ ...d.data(), id: d.id }));
}
async function record(db, uid, type, key, books = false) {
  const s = await (
    books ? db.collection("accountingBooks").doc(uid) : root(db, uid)
  )
    .collection(type)
    .doc(id(key))
    .get();
  if (!s.exists) throw Error("Record not found in this business.");
  return { ...s.data(), id: s.id };
}
async function statementInputs(db, uid) {
  const [config, documents, deposits] = await Promise.all([
    record(db, uid, "settings", "profile", true),
    rows(db, uid, "documents", true),
    rows(db, uid, "deposits", true),
  ]);
  return { config, data: { documents, deposits } };
}
async function snapshot(db, uid, pointer, settings, now, inputs) {
  const day = local(now, settings.timezone).day,
    reminder = pointer.reminder === true;
  let customer,
    business,
    doc,
    issuedCustomer,
    contactId,
    canonical,
    number = "",
    dueDate = "",
    balance = 0,
    detail;
  if (pointer.type === "invoice") {
    let source = pointer.source,
      key = id(pointer.id);
    if (source === "accounting") {
      doc = await record(db, uid, "documents", key, true);
      if (doc.kind !== "invoice")
        throw Error("Only customer invoices can be emailed.");
      if (doc.source === "portal") {
        source = "portal";
        key = id(doc.sourceId);
      }
    }
    if (source === "portal") {
      const invoice = await record(db, uid, "invoices", key),
        job = await record(db, uid, "jobs", invoice.jobId);
      if (
        invoice.status === "void" ||
        invoice.status === "superseded" ||
        job.invoiceId !== key
      )
        throw Error(
          "This invoice was voided or replaced. Open the current invoice.",
        );
      if (job.needsInvoiceReplacement)
        throw Error(
          "Approved work changed. Replace the invoice before emailing.",
        );
      contactId = invoice.clientId;
      doc = invoice.document;
      issuedCustomer = doc.client;
      const payments = (await rows(db, uid, "payments")).filter(
        (p) => p.jobId === invoice.jobId && !p.voided,
      );
      const paid = Math.min(
        doc.totalCents,
        F.sum(payments.map((p) => p.amountCents)),
      );
      balance = Math.max(0, doc.totalCents - paid);
      detail = {
        kind: "invoice",
        number: doc.number,
        date: doc.date,
        dueDate: doc.dueDate,
        title: doc.title,
        lines: doc.lines.map((l) => ({
          description: l.description,
          amountCents: l.priceCents,
          group: l.group || "",
        })),
        subtotalCents: doc.subtotalCents,
        discountCents: doc.discountCents || 0,
        taxCents: doc.taxCents,
        totalCents: doc.totalCents,
        paidCents: paid,
        creditedCents: 0,
        balanceCents: balance,
        terms: doc.terms || "",
      };
      if (invoice.replacesId) {
        const previous = await record(db, uid, "invoices", invoice.replacesId);
        detail.replacesNumber = previous.document.number;
      }
      business = doc.business;
      canonical = "portal:" + key;
    } else if (source === "accounting") {
      if (doc.status === "void") throw Error("This invoice was voided.");
      contactId = doc.contactId;
      balance = doc.balanceCents;
      business = doc.business;
      issuedCustomer = doc.contactDetails;
      detail = {
        kind: "invoice",
        number: doc.number,
        date: doc.date,
        dueDate: doc.dueDate,
        title: doc.title,
        lines: doc.lines.map((l) => ({
          description: l.description,
          amountCents: l.amountCents,
        })),
        subtotalCents: doc.subtotalCents,
        taxCents: doc.taxCents,
        totalCents: doc.totalCents,
        paidCents: doc.paidCents,
        creditedCents: doc.creditedCents,
        balanceCents: doc.balanceCents,
        opening: doc.opening || false,
        terms: business.instructions || "",
      };
      canonical = "accounting:" + key;
    } else throw Error("Invalid invoice source.");
    number = detail.number;
    dueDate = detail.dueDate;
    pointer = { type: "invoice", source, id: key };
  } else if (pointer.type === "statement") {
    contactId = id(pointer.customerId);
    const material = inputs || (await statementInputs(db, uid)),
      cfg = material.config;
    if (!cfg.active)
      throw Error("Activate and review Accounting before emailing statements.");
    const data = { ...material.data };
    customer = await record(db, uid, "clients", contactId);
    data.clients = [customer];
    const a = C.account(data, "customer", contactId, day);
    balance = a.summary.net;
    business = cfg;
    detail = {
      kind: "statement",
      date: day,
      startDate: cfg.startDate,
      open: a.open.map((d) => ({
        canonical:
          d.source === "portal" ? "portal:" + d.sourceId : "accounting:" + d.id,
        number: d.number,
        date: d.date,
        dueDate: d.dueDate,
        totalCents: d.totalCents,
        paidCents: d.paidCents,
        creditedCents: d.creditedCents,
        balanceCents: d.balanceCents,
        opening: !!d.opening,
      })),
      funds: a.funds
        .filter((f) => f.remainingCents > 0)
        .map((f) => ({
          date: f.date,
          kind: f.kind || "deposit",
          remainingCents: f.remainingCents,
        })),
      summary: a.summary,
      buckets: a.buckets,
    };
    canonical = "statement:" + contactId;
    pointer = {
      type: "statement",
      customerId: contactId,
      ...(reminder ? { reminder: true } : {}),
    };
  } else throw Error("Choose an invoice or customer statement.");
  customer ||= await record(db, uid, "clients", contactId);
  let recipient;
  try {
    recipient = email(customer.email);
  } catch {
    throw Error(
      "Add a valid email address for " + customer.name + " before emailing.",
    );
  }
  business ||= {};
  const safeBusiness = {
    name: business.name || "Your business",
    contact: business.contact || "",
    instructions: business.instructions || "",
  };
  const safeCustomer = {
    name: issuedCustomer?.name || customer.name,
    email: recipient,
    address: issuedCustomer?.address ?? customer.address ?? "",
  };
  const prefix = reminder ? "reminder" : pointer.type;
  const vars = {
    business: safeBusiness.name,
    customer: customer.name,
    number,
    balance: M.money(balance),
    dueDate,
  };
  const output = {
    pointer,
    canonical,
    customerId: contactId,
    customer: safeCustomer,
    business: safeBusiness,
    document: detail,
    balance,
    to: recipient,
    sender: settings.sender,
    connectionId: settings.connectionId,
    subject:
      (detail.replacesNumber ? "Revised: " : "") +
      template(settings[prefix + "Subject"], vars),
    body:
      (detail.replacesNumber
        ? "This invoice replaces " + detail.replacesNumber + ".\n\n"
        : "") + template(settings[prefix + "Body"], vars),
  };
  return {
    ...output,
    fingerprint: hash(output),
    archived: customer.archived === true,
  };
}
module.exports = { root, rows, record, snapshot, statementInputs };
