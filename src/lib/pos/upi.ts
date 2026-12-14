/** UPI "pay" links (NPCI deep-link format) for the checkout QR: any UPI app opens with the payee and amount filled in. */

export const UPI_ID_RE = /^[a-z0-9._-]{2,256}@[a-z][a-z0-9.-]{1,63}$/i;

export function upiPayLink(p: { upiId: string; payee: string; amountPaise: number; note?: string }) {
  const q = new URLSearchParams({
    pa: p.upiId,
    pn: p.payee.slice(0, 50),
    am: (p.amountPaise / 100).toFixed(2),
    cu: "INR",
  });
  if (p.note) q.set("tn", p.note.slice(0, 50));
  // UPI apps expect %20 rather than + for spaces.
  return `upi://pay?${q.toString().replace(/\+/g, "%20")}`;
}
