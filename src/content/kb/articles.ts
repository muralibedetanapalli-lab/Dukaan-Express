import { PARTNER_MANUAL } from "./partner-manual";

/**
 * The partner knowledge base: every manual and how-to guide for Dukaan Partner.
 * `for` decides who sees an article: shop owners, outlet staff (counter / kitchen logins) and dealers.
 * Bodies are Markdown (see components/kb/markdown.tsx); `kb:slug` links to another article.
 */
export type KbAudience = "owner" | "staff" | "dealer";
export type KbArticle = { slug: string; title: string; summary: string; group: string; for: KbAudience[]; minutes: number; body: string; download?: { href: string; label: string } };

const billChecks = `
**Bill checks** shows the owner (and the outlet's manager) every time money came off a bill, and lets them decide first when it matters.

## Turn on approvals (owner)

1. Open **Billing → Bill checks**.
2. Under **Rules**, switch on **Staff must ask first**.
3. Set the discount staff can give on their own. It starts at **5%**.
4. Tap **Save**.

With it on, staff need approval for:

- a discount above the limit;
- a table's bill that is below what the table ordered.

Every discount also needs a reason. With it off, nothing is stopped, but everything is still recorded.

## Asking for approval (staff)

1. At checkout, enter the discount and the reason.
2. Tap **Ask for approval**. Keep the screen open while you wait.
3. When it says **Approved**, tap **Complete bill**.

The approval works for that one bill only. If the bill changes, ask again.

> **No internet?** The bill goes through and is marked for the owner to check.

## Approving (owner or manager)

You get a notification. Open **Bill checks**, look at the request under **Waiting for an answer**, and tap **Approve** or **Decline**. You can add a note.

A **manager** can approve for their own outlet, up to **Most a manager can approve off one bill** (it starts at ₹500). Refunds already given on that bill count towards it. A manager can't approve what they asked for themselves. Everything else waits for the owner.

## Alerts

Switch on **Alerts** under **Rules** to get a notification when something is unusual: a lot of discounts, items taken off, refunds, the same bill printed again and again, cash short at the end of a shift, and more. Set each figure to suit your shop, or empty it to switch that alert off.

Alerts show at the top of **Bill checks** until someone taps **Checked**. An alert is a reason to look. It doesn't mean someone did something wrong.

## Refund or cancel a bill

1. Open **Billing → Bills** and tap the bill.
2. Tap **Refund** (staff see **Ask for a refund**).
3. Choose the items, or enter an amount.
4. Choose how the money goes back, give a reason and confirm.

The bill itself never changes. You see what was billed at first, the refund, and the new total. Cash refunds come off the cash that should be in the drawer when you [close the day](kb:close-day-and-reports). For a bill on khata, the amount comes off what the customer owes.

Use **Cancel bill** only when the whole bill was a mistake.

## What is recorded

- Discounts, refunds and cancelled bills
- Items removed from a table's order, and kitchen items cancelled with the reason
- Bills on hold that were removed or lowered, and bills cleared before saving
- Trying to bill the same held bill twice
- Bills printed again (the paper says **DUPLICATE COPY**)
- Trying to bill the same table twice
- A day's cash count that was changed later

Items marked **To check** are worth a look. They don't mean someone did something wrong. Tap **Checked** when you have looked.

Nobody can edit or delete these records, including the owner.
`;

const startBillingFree = `
Any shop or restaurant can start billing on Dukaan Express on their own, in a few minutes. Start on the **Free plan** and upgrade to **Standard** or **Pro** whenever you need more.

## Sign up

1. Open **Dukaan Partner** (or the website) and go to the **Staff login**.
2. Tap **New organization? Sign up here**.
3. Enter your name, mobile number, email and a password. Verify the email with the code sent to it.
4. Enter your organization's name, address, city and pincode.
5. Tap **Create account**.
6. **Choose your plan.** Free is already selected: tap **Continue with Free** to start billing, or pick Standard or Pro and pay online.

> The Dukaan Express team gets a note that you signed up, in case you need help getting started.

## The plans

| | Free | Standard | Pro |
|---|---|---|---|
| Price | ₹0 | ₹6,000 + GST / year | ₹12,000 + GST / year |
| Counter billing, menu, khata, close day | Yes | Yes | Yes |
| Inventory management | | Yes | Yes |
| Accounts: profit & loss, expenses, reports | | Yes | Yes |
| Outlets | 1 | 2 | 5 |
| Staff logins | 1 | 5 | 20 |
| Table management, kitchen KOT and waiters (see [Tables, kitchen KOT and waiters](kb:restaurant-tables-kot)) | | | Yes |
| Table QR ordering, live order updates, automated WhatsApp bills | | | Coming soon |

On the Free plan, Inventory and Accounts show a **lock** in the menu; opening them explains what they do and links to the plans.

## Upgrade or renew

1. Tap **Free plan · Upgrade** at the bottom of the menu (or **Your plan** in the menu at the top on a phone).
2. Pick **Standard** or **Pro**.
3. Tap **Pay and upgrade** and pay with UPI, card or net banking. You pay the price plus 18% GST (₹7,080 for Standard, ₹14,160 for Pro).
4. The plan switches on as soon as the payment goes through. The GST invoice appears in **Invoices** shortly after.

- Paid plans run for **one year** from the day you pay. The plan page shows the end date.
- To **renew**, open the plan page, keep your plan selected and tap **Renew for 1 year**. The new year is added to your current end date.
- Moving from Standard to **Pro** starts a new year from that day.
- If a plan isn't renewed, the shop goes back to **Free** at the end date. Your bills, stock and staff logins are kept, but Inventory and Accounts lock again and you can't add outlets or logins above the Free limits.
- **Online orders** (your shop listed in the Dukaan Express app) are set up by the Dukaan Express team: use the contact buttons on the plan page.
`;

const counterBilling = `
**New bill** is the billing counter. It works on a phone, a tablet or a computer, and keeps working without internet.

## Make a bill

1. Tap items to add them. Tap again to add one more, or change the quantity on the bill.
2. Use **Search** (or scan a barcode, for product lists) to find an item quickly.
3. Something not in your list? Tap **Custom item**, enter a name and price. It's only added to this bill.
4. Add a **Discount** if needed, then tap **Checkout**.
5. Choose how the customer pays: **Cash**, **UPI**, **Card**, **Other** or **Khata**.
6. Tap **Complete bill**. The bill prints by itself (if a printer is chosen in **Printer & settings**). Then **Print duplicate** prints a copy marked DUPLICATE COPY, and **Share on WhatsApp** sends the bill to the customer.

For **cash**, enter what the customer gave and the app shows the change. For **UPI**, a QR code shows on the screen: the customer scans it with any UPI app. Check the money has arrived in your UPI app before completing the bill.

> To show the UPI QR, the owner adds the shop's UPI ID (like *shopname@okaxis*) in **Billing → Printer & settings**.

## Items sold by weight

Kiranas can sell loose items by **kg, g, litre or ml** (set the item's unit in Inventory). Tapping such an item asks how much: type the weight, for example 0.75 kg, and the price is worked out.

## Hold a bill

Customer still deciding? Tap **Hold** to put the bill aside and serve the next customer. Give it a name to find it by (or just press Enter). It gets a number, **H001**, **H002**…

- Held bills are at the top of the screen on **every counter** of the outlet. Tap one to **resume** it, or tap **All** to search by number, name, mobile or table.
- Hold it again and it keeps its number. Complete the bill and it leaves the list.
- If a bill is open on another counter, you'll see whose. **Open here instead** takes it over. A held bill can only be billed once.
- **No internet?** The bill is held on this device and gets its number when the internet is back.
- Removing a held bill is recorded for the owner in [Bill checks](kb:bill-checks).

## Without internet

If the internet drops, bills are **saved on the phone** and get their bill number when the phone is back online. Keep billing as normal; don't log out until they have synced.

## Menu or product list

In **Printer & settings**, the owner chooses what the counter bills from:

- **Menu** (restaurants, tiffin centres, cafes): tap tiles; items are added under **Billing → Menu**. Ready items sent by a central kitchen also show here with the quantity left (see [Inventory and transfers](kb:inventory-and-transfers)).
- **Product list** (kiranas, supermarkets): search or scan; stock is counted. Needs Inventory (Standard or Pro plan).

## Bills, cancelling and receipts

- **Bills** lists the day's bills. Open one to reprint or share it.
- Only the **owner** can cancel a bill (with a reason). It no longer counts in sales and its items go back to stock.
- **Printer & settings** has the shop logo printed at the top of bills, a thank-you line, token numbers that restart every day, and automatic printing after each bill.
- Shops not registered for GST can turn on **Bills without GST (Bill of Supply)**.

See also [Bill printer](kb:printer) and [Close day and reports](kb:close-day-and-reports).
`;

const khata = `
**Khata** is for regular customers who buy now and pay later. Find it in **Billing → Khata**.

## Add a customer

Tap **New khata customer** and enter the name, mobile (optional, but it lets you send WhatsApp reminders), what they **already owe**, and an optional **credit limit**.

## Bill on khata

1. Make the bill as usual and tap **Checkout**.
2. Choose **Khata** and pick the customer (search by name or mobile), or add a new one there.
3. If they pay part now, enter it in **Paid now**. The rest goes on their khata.
4. The screen shows their **khata after this bill**. If it goes over their credit limit, you'll see a warning.

The receipt shows what was paid now and what went **on khata**.

## Record a payment

Open the customer and tap **Receive payment**. Enter the amount and how they paid (cash, UPI, card or other). Cash payments count in the day's cash at **Close day**.

## Statement and reminders

Each customer's page has a full **statement**: every khata bill and payment with the running balance. Use **WhatsApp reminder** to send them what they owe. **Add amount owed** records something they owe that isn't a bill. The Khata list shows **To collect**, the total all customers owe, and flags anyone **over limit**.

> A mistake? The owner can delete a wrong payment or entry from the statement. Cancelling a khata bill takes it off the customer's khata too.
`;

const closeDay = `
## Close day

At the end of each day, open **Billing → Close day**.

1. Check the day's sales by payment type and the top items.
2. The app shows **Cash that should be in the drawer**: cash sales, plus khata payments taken in cash, minus expenses paid in cash.
3. Count the cash and enter it in **Cash counted in the drawer**. Any difference is shown as short or extra.
4. Tap **Close day**. You can correct it later with **Update day close**.

Each outlet closes its own day.

## Cash shifts

With more than one person at the counter, shifts show whose drawer the cash was in. The owner switches on **Cash shifts** in **Billing → Bill checks → Rules**.

**Staff**

1. Open **Billing → Shift**, tap **Open shift** and enter the cash already in the drawer. Billing needs an open shift.
2. Use **Put cash in** and **Take cash out** for change from the bank or cash given to the owner.
3. At the end, tap **Count cash and close** and enter what you counted.
4. If it doesn't match, the app shows the difference. Count again, or write what happened.

**Manager or owner**

Closed shifts show in **Bill checks** and **Close day** with what the drawer should have held. Look at each one and tap **Checked**. If someone left without closing, tap **Close it** and count the drawer for them. With shifts on, a manager or the owner closes the day once every shift is closed. There is no second count: the day shows how the drawers came out together.

> **No internet?** Bills still go through, and count in the shift they were made in. A shift needs internet to open and close.

## Expenses

Staff record money spent from the counter (milk, gas, cleaning) in **Billing → Expenses**. Owners see and add expenses in **Accounts**. Expenses need the **Standard** or **Pro** plan.

## Reports and downloads

**Billing → Reports** (Standard or Pro plan) shows any period:

- Sales **day by day**, **best sellers**, and **payments** by type
- **Expenses** by type, and **khata payments received**
- **By branch** for shops with more than one outlet

Download any report as **Excel (.xlsx)** or **PDF** to share with your accountant. **Accounts** shows profit & loss: sales minus expenses and stock purchases.
`;

const outletsAndStaff = `
A shop can have more than one **outlet** (branch): for example a **central kitchen** and the counters it supplies. Each outlet has its own bills, stock, cash and day close. The menu and the stock categories are shared.

## How many outlets

Your plan sets how many outlets you can have: Free 1, Standard 2, Pro 5 (see [Sign up your organization](kb:start-billing-free)). The owner adds them in **Branches** until the limit is reached. The plan page shows how many are used.

To work at another outlet, the owner switches outlet at the top of the menu.

## Staff logins

In **Billing → Staff logins** the owner adds a login for each person. Each login works at **one outlet** and sees only what the owner allows:

| Access | For | Can do |
|---|---|---|
| **Billing only** | Counter staff | See the menu and bill, today's bills, khata, close day. No inventory, no menu changes |
| **Inventory & transfers** | A central kitchen or store | Add stock, record use and wastage, count stock, send stock to outlets. No billing |
| **Billing + inventory** | A small outlet run by one person | Both |
| **Manager** | The person in charge of an outlet | Both, and approve refunds and discounts up to your limit, check shifts and alerts, and see this outlet's reports |

### See a person's details and change their role

1. In **Staff logins**, tap **Details & role** next to the person.
2. You see their contact details, outlet, last sign-in, the bills they made, and every change to their login.
3. Under **Role and permissions**, pick a role, or tick exactly what they can do. For example, tick **Waiter** and **Kitchen** for someone who does both.
4. Tap **Save permissions**. It applies on the next page they open.

**Manager** always includes billing. Some ticks need their module on your plan: inventory, waiter management or kitchen KOT.

Staff sign in at the same **Staff login** with their email and password, and land on the right screen. The owner can also change a login's outlet from the list, reset its password, or switch it off.

> Inventory access needs the **Standard** or **Pro** plan.

## Example: a central kitchen and one outlet

1. In **Branches**, name the first outlet **Central kitchen** and add **Banjara Hills**.
2. In **Staff logins**, add **Kitchen** at Central kitchen with **Inventory & transfers**, and **Counter** at Banjara Hills with **Billing only**.
3. The kitchen adds what it cooks as **menu items** with a selling price, for example *Chicken bucket, ₹499*.
4. It sends 100 buckets to Banjara Hills as **Menu items**. They show on the Banjara Hills menu straight away with **100 left**.
5. The counter bills them; each bill takes them off the outlet's stock.

See [Inventory and transfers](kb:inventory-and-transfers) for the details.
`;

const inventory = `
**Inventory** (Standard and Pro plans) keeps stock for each outlet, organised in categories.

## Two kinds of items

| Type | Use it for | Selling price |
|---|---|---|
| **Raw material** | Ingredients and supplies: rice, oil, chicken, packing | Not needed |
| **Menu item** | Ready-to-sell items made in the kitchen: buckets, biryani packs, sweets | Needed. It shows on an outlet's menu with the quantity left |

Kiranas that bill from their product list give items a selling price to bill them.

## Add and update stock

1. Add a **category** (for example *Kitchen* or *Ready food*), then **+ Item**: name, unit, quantity now, and the cost (optional).
2. **Add** records stock coming in (a purchase, or what the kitchen made today). A paid purchase also goes into Expenses if you have Accounts.
3. **Use** records what was used. **Wasted / damaged** and **Count stock** are under **⋮**.
4. **History** shows every change with who made it.

Set **Alert when below** to see items running low.

## Send stock to another outlet

Open **Transfers** and tap **Send stock**. Pick the outlet and choose how to send:

- **Raw materials**: they leave this outlet now and show as **on the way**. The other outlet opens **Transfers → Receive**, checks what arrived and enters anything short or damaged.
- **Menu items**: ready to sell. They are added to the other outlet's stock **at once** and show on its menu with the quantity sent. You can set the price per item; it starts at the item's selling price.

A transfer that hasn't been received yet can be **cancelled**; the stock goes back.

## Who can do what

- **Owner**: everything, at every outlet (switch outlet in the menu).
- **Inventory & transfers** logins (central kitchen): add items and stock, use, count, send and cancel transfers at their outlet.
- **Billing only** logins: only receive transfers sent to their outlet.
- Deleting items and categories is for the owner.
`;

const printer = `
Dukaan Partner prints bills on **Bluetooth thermal printers** (58 mm and 80 mm).

## Connect the printer

1. Switch the printer on. On the phone, open **Settings → Bluetooth** and pair the printer (the PIN is usually 0000 or 1234).
2. In Dukaan Partner, open **Billing → Printer & settings** and choose the printer from the list.
3. Pick the **paper width** and tap **Print a test page**. You should see *Printer test* come out.

Bills now print by themselves after **Complete bill**. To print only when you tap, turn off **Print automatically after each bill**.

## On a Windows PC

The **Dukaan Partner app for Windows** prints straight to the printer, with no print window. On the PC, open **partner.thedukaanexpress.com** and click **Download for Windows** under the login, then open the downloaded file. It uses the same login as your phone. Windows may say the publisher is unknown: check you downloaded it from our site before you continue.

1. **USB printer:** install its Windows driver. **Bluetooth printer:** pair it in Windows **Settings → Bluetooth**.
2. Open **Billing → Printer & settings** and choose the **Bill printer**. For a **network (LAN)** printer, open **Printer not in the list?** and type its IP address.
3. Pick the paper width and tap **Print a test page**.
4. Choose a **Kitchen printer** too if you print kitchen tickets. It can be the same printer.

You can also have the **cash drawer** open after a cash bill, fill the whole screen, and open the app when the PC starts.

> Open **New bill** once with internet on each PC. After that the app opens for billing even when the internet is down.

## On the bill

- **Shop logo** at the top (owner uploads it here)
- A thank-you line at the bottom, such as *Thank you! Visit again.*
- **Token number** on each bill, restarting every day (good for counters with a pickup call)
- A **UPI ID** to show a pay-by-QR on the checkout screen

> Printer not in the list? Pair it in the phone's Bluetooth settings first, and allow Dukaan Partner to use nearby devices.
`;

const restaurant = `
For restaurants that serve at tables. Three modules work together: **Table management**, **Kitchen KOT** and **Waiter management**. They come with the **Pro** plan, and the Dukaan Express team can switch them on for a custom plan.

## Set up your tables

1. Open **Restaurant → Tables** and tap **Set up tables**.
2. Enter how the names start (e.g. **T**), the first number and how many (e.g. T1 to T10), the seats, and an area if you have more than one (e.g. **AC hall**, **Garden**).
3. Tap **Add**. Use the pencil to rename a table or change its seats; the bin removes a table that has no running order.

Each outlet has its own tables.

## Take an order

1. Tap a free table, choose the number of guests (and, at the counter, the waiter), then **Open and take order**.
2. Tap items on the menu. Tap a new item on the order to add a note for the kitchen, like *less spicy*.
3. Tap **Send to KOT**. The items go to the kitchen screen as a numbered **KOT** (kitchen order ticket), and print in the kitchen if you set up a kitchen printer (below). The item then shows **Printed**.
4. Add more items at any time and send them again: each send is a new KOT.

Opened a table but nothing was ordered? Go **back** or tap **Close table**, and it's vacant again. Going back leaves it open if someone else opened it, or it was given to a waiter or put on hold; **Close table** always frees it.

For a parcel, tap **Takeaway** on the Tables screen.

## Share a table

Different guests can sit at the same table, each with their own order, kitchen tickets and bill.

1. Choose the **number of guests** when you open the table. Three guests at a 6-seat table leave 3 seats free.
2. Tap **Party · 3 free** under the table to seat the next guests.
3. The parties become **T7-A**, **T7-B**, **T7-C**, on screen and on kitchen tickets. Tap a party to add items or bill it.

When a party's bill is saved, only its seats become free. Leave the number of guests empty to give one party the whole table.

## Join tables for a big party

1. Open a free table and enter the guests, e.g. **20**. If they don't fit, choose more tables under **Join more tables**.
2. The party is **T2+T3+T4**, with one order and one bill.
3. Before you send to the kitchen, choose the table the food goes to. The ticket says **T3 (T2+T3+T4)**.

To add or give back a table later, open the order and choose **⋮ → Guests and joined tables**. Only free tables can be joined. The counter or owner can also seat more guests than there are seats (**extra chairs**).

## Hold a table's order

From **⋮ → Hold with a name**, or **Hold** on the bill. The order, tickets and seats stay as they are; the counter finds it by its number or name.

## If guests stay after paying

Normally a table is free as soon as it's billed. The owner can change this in **Set up tables**: turn off **Free the table when it's billed**, and the table shows **Paid** until someone taps it and chooses **Guests left**.

Without the Kitchen KOT module, the button is **Add to order** and there's no kitchen screen.

## On the Tables screen

- The top shows how many **tables** and **seats** are available. Seats left at a shared table count too.
- **Vacant** tables have a dashed border. A **green** table has a running order with its total, time open, guests and waiter.
- A table that **flashes amber** has food ready to serve.
- Tap a running table to open its order. From **⋮** you can **move** it to a table with room, change the waiter (counter) or cancel it (counter, with a reason once food was sent).

## The kitchen screen

**Restaurant → Kitchen** shows tickets in three columns: **New**, **Cooking** and **Ready to serve**, oldest first, with the minutes waiting (amber after 10, red after 20).

- Tap **Start cooking**, then **Ready**. The waiter's table turns amber.
- The waiter taps **Served** on the table's order.
- A new ticket **beeps**. **Auto-print** prints new tickets from this screen. Leave it off if the shop PC already prints them.
- An item cancelled after it was sent stays on the ticket, struck out.

## Print tickets in the kitchen by themselves

You need the **Dukaan Partner** app on a Windows PC in the shop, and a network (LAN) receipt printer in the kitchen on the same network as that PC.

1. On the PC, open **Billing → Printer & settings → Kitchen printer**.
2. Open **Printer not in the list?**, type the printer's IP address and choose **Use it**. Print a test ticket.
3. Keep **Print every new ticket by itself** on.

Every ticket sent from any phone or PC of the outlet now prints in the kitchen within a few seconds. Keep the PC on, signed in and with the app open. If the printer is off or out of reach, the PC shows a message and the ticket prints once it's back (tickets older than an hour don't).

**Takeaway at the counter:** turn on **Send counter bills to the kitchen (KOT)** in **Billing → Printer & settings** and press **Save**. When you save a new bill, its items go to the kitchen as **Takeaway #7** (the bill's token number). A bill made without internet goes once it's back.

Items cancelled after a ticket printed don't print again: tell the kitchen.

## Bill a table

At the counter, open the table and tap **Bill**. The billing screen opens with the table's items: collect the payment as usual (cash, UPI, card or khata). When the bill is saved, the party's seats become free.

## Waiters

1. Go to **Billing → Staff logins**, add a login and choose **Waiter** (or **Kitchen** for the kitchen screen).
2. A waiter sees only **Tables** on their phone. They open tables, take orders and send them, but can't bill or cancel food already sent.
3. **Restaurant → Waiters** shows each waiter's tables, guests and billed sales for a day.
`;

export const KB_ARTICLES: KbArticle[] = [
  { slug: "start-billing-free", title: "Sign up your organization", summary: "Sign up yourself, then choose Free, Standard or Pro.", group: "Getting started", for: ["owner", "dealer"], minutes: 2, body: startBillingFree },
  { slug: "counter-billing", title: "Counter billing", summary: "Make bills, UPI QR, weights, hold bills, offline billing and receipts.", group: "Billing", for: ["owner", "staff", "dealer"], minutes: 4, body: counterBilling },
  { slug: "bill-checks", title: "Bill checks: approvals, refunds and what staff changed", summary: "Approve big discounts, refund a bill, and see removed items, cancelled bills and reprints.", group: "Billing", for: ["owner", "staff", "dealer"], minutes: 4, body: billChecks },
  { slug: "khata", title: "Khata (customer credit)", summary: "Customers who buy now and pay later: bills, payments, statements, reminders.", group: "Billing", for: ["owner", "staff", "dealer"], minutes: 3, body: khata },
  { slug: "close-day-and-reports", title: "Close day and reports", summary: "Count the cash, record expenses, and download reports as Excel or PDF.", group: "Billing", for: ["owner", "staff", "dealer"], minutes: 2, body: closeDay },
  { slug: "printer", title: "Bill printer (phone and PC)", summary: "Connect the printer, test it, and set the logo, tokens and UPI QR.", group: "Billing", for: ["owner", "staff", "dealer"], minutes: 2, body: printer },
  { slug: "restaurant-tables-kot", title: "Tables, kitchen KOT and waiters", summary: "Set up tables, take orders, send KOTs to the kitchen screen, and bill a table.", group: "Restaurant", for: ["owner", "staff", "dealer"], minutes: 4, body: restaurant },
  { slug: "outlets-and-staff", title: "Outlets, staff logins and a central kitchen", summary: "More than one outlet, and logins for billing only, inventory, or both.", group: "Outlets and stock", for: ["owner", "dealer"], minutes: 3, body: outletsAndStaff },
  { slug: "inventory-and-transfers", title: "Inventory and transfers", summary: "Raw materials and menu items, stock in and out, sending stock to outlets.", group: "Outlets and stock", for: ["owner", "staff", "dealer"], minutes: 4, body: inventory },
  {
    slug: "partner-manual",
    title: "Dukaan Partner user manual",
    summary: "Onboarding shops and riders, step by step, with screenshots.",
    group: "Manuals",
    for: ["owner", "dealer"],
    minutes: 15,
    body: PARTNER_MANUAL,
    download: { href: "/kb/Dukaan-Partner-User-Manual.docx", label: "Download (Word)" },
  },
];

export const KB_GROUPS = ["Getting started", "Billing", "Restaurant", "Outlets and stock", "Manuals"];

export const articlesFor = (who: KbAudience) => KB_ARTICLES.filter((a) => a.for.includes(who));
