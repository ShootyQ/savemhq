"use strict";
const PDFDocument = require("pdfkit"),
  { money } = require("../accounting/model");
function render(snapshot) {
  return new Promise((resolve, reject) => {
    const pdf = new PDFDocument({
        size: "LETTER",
        margin: 48,
        bufferPages: true,
        info: {
          Title:
            snapshot.document.kind === "test"
              ? "Gmail connection test"
              : snapshot.document.kind === "invoice"
                ? "Invoice " + snapshot.document.number
                : "Customer statement",
          Author: snapshot.business.name,
        },
      }),
      chunks = [];
    pdf.on("data", (c) => chunks.push(c));
    pdf.on("error", reject);
    pdf.on("end", () => resolve(Buffer.concat(chunks)));
    const text = (v, size = 10) => {
      if (pdf.y > 680) pdf.addPage();
      pdf
        .font("Helvetica")
        .fontSize(size)
        .text(String(v ?? ""), { lineGap: 3 });
    };
    const heading = (v) => {
      pdf.moveDown(0.6);
      text(v, 15);
      pdf.moveDown(0.3);
    };
    text(snapshot.business.name, 20);
    text(snapshot.business.contact);
    pdf.moveDown();
    text(snapshot.customer.name, 13);
    text(snapshot.customer.address);
    text(snapshot.customer.email);
    pdf.moveDown();
    const d = snapshot.document;
    if (d.kind === "test") {
      heading("Gmail connection test");
      text(
        "This is the connection test you requested. No invoice or payment was created.",
      );
    } else if (d.kind === "invoice") {
      heading((d.replacesNumber ? "Revised invoice " : "Invoice ") + d.number);
      if (d.replacesNumber) text("Replaces invoice " + d.replacesNumber + ".");
      text(`${d.date} | Due ${d.dueDate}`);
      text(d.title, 12);
      pdf.moveDown();
      for (const l of d.lines)
        text(
          `${l.group ? l.group + " | " : ""}${l.description}    ${money(l.amountCents)}`,
        );
      pdf.moveDown();
      text("Subtotal: " + money(d.subtotalCents));
      if (d.discountCents) text("Discount: " + money(d.discountCents));
      text("Tax: " + money(d.taxCents));
      text("Total: " + money(d.totalCents));
      text("Paid / applied: " + money(d.paidCents));
      text("Credits / refunds: " + money(d.creditedCents));
      heading("Current invoice balance: " + money(d.balanceCents));
      if (d.opening) text("Reviewed opening balance");
      text(d.terms);
    } else {
      heading("Customer statement");
      text("Generated " + d.date + " | Current open items | USD");
      text(
        "Books start " + d.startDate + ". This is not a backdated statement.",
      );
      if (!d.open.length) text("No outstanding invoices.");
      for (const item of d.open) {
        heading(
          item.number + (item.opening ? " | Reviewed opening balance" : ""),
        );
        text(`Issued ${item.date} | Due ${item.dueDate}`);
        text(
          `Original ${money(item.totalCents)} | Paid/applied ${money(item.paidCents)} | Credits/refunds ${money(item.creditedCents)} | Remaining ${money(item.balanceCents)}`,
        );
      }
      heading("Outstanding invoices: " + money(d.summary.outstanding));
      text(
        d.buckets
          .map(
            (n, i) =>
              ["Current", "1–30 days overdue", "31–60", "61–90", "Over 90"][i] +
              ": " +
              money(n),
          )
          .join(" | "),
      );
      heading("Unapplied deposits & credits");
      for (const f of d.funds)
        text(
          `${f.date} | ${f.kind === "customer-credit" ? "Customer credit" : "Deposit"} | ${money(f.remainingCents)}`,
        );
      text(
        "Available funds: " +
          money(d.summary.available) +
          ". These funds have not yet been applied to individual invoices.",
      );
      heading("Net balance after available funds: " + money(d.summary.net));
      if (d.summary.net < 0)
        text("Credit balance available for future invoices or refund.");
    }
    pdf.moveDown();
    text(snapshot.business.instructions);
    const range = pdf.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      pdf.switchToPage(i);
      pdf
        .fontSize(8)
        .text(`Page ${i + 1} of ${range.count}`, 48, 750, { lineBreak: false });
    }
    pdf.end();
  });
}
module.exports = { render };
