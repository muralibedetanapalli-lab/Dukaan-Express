/** Sending bills made on the device to the server (used by the billing screen). */

/** Highest price of one item, and highest value of one bill, in paise. The server refuses anything above. */
export const MAX_ITEM_PRICE = 10_000_000;
export const MAX_BILL_TOTAL = 2_000_000_000;

type Saved = { clientId: string; id: string; number: number };
type Failure = { status?: number; message?: string };

/** The server read the bill and said no, so sending it again won't help. (401/403/429 and 5xx are about the login or server, not this bill.) */
export const isRefused = (e: unknown) => [400, 404, 409, 422].includes((e as Failure | null)?.status ?? 0);

/**
 * Send all bills together. If the server refuses the batch, send them one by one, so only the bad bill is set aside
 * and the others are saved. Sending a saved bill again is safe (the server returns the first copy).
 */
export async function sendBills<B extends { clientId: string }>(bills: B[], post: (bills: B[]) => Promise<Saved[]>) {
  const saved: Saved[] = [];
  const refused = new Map<string, string>();
  const refuse = (b: B, e: unknown) => refused.set(b.clientId, (e as Failure).message || "The server refused this bill");
  let error: unknown = null;
  try {
    saved.push(...(await post(bills)));
  } catch (e) {
    if (!isRefused(e)) error = e;
    else if (bills.length === 1) refuse(bills[0], e);
    else {
      for (const b of bills) {
        try {
          saved.push(...(await post([b])));
        } catch (one) {
          if (isRefused(one)) refuse(b, one);
          else {
            error = one; // connection or server problem: the rest wait for the next try
            break;
          }
        }
      }
    }
  }
  return { saved, refused, error };
}

/** Server message in plain words: "bills.0.items.0.unitPrice: Too big…" means nothing at a counter. */
export function billErrorText(message: string) {
  if (/unitPrice: Too big/.test(message)) return "An item's price is more than ₹1,00,000";
  return message.replace(/^bills(\.\w+)*: /, "");
}
