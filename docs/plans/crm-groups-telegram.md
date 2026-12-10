# Customer groups and Telegram messages

Status: built on branch `feature-backlog`. Both are paid, as the owner decided for CRM (profiles free; loyalty
and groups paid): groups are the Pro feature `crm.groups` (migration `0026`), Telegram messages the Pro feature
`crm.messaging` (migration `0025`); both in Pro and Multi-branch, no new plan or add-on. SMS is **not** included: it costs
money per message, while Telegram is free and widely used in Cambodia.

## Customer groups (Pro)

* A group is a name (unique, case ignored) and an optional description: VIP, Wholesale, Office lunch.
* **Customers → Groups** lists them with how many customers are in each (and how many of those are on
  Telegram); clicking one filters the list. Renaming or deleting a group keeps its customers.
* A customer's profile has a **Groups** card with a tick box per group. From the list, **Add the customers
  shown to a group** adds the current page (after search and filters) at once (up to 500 per call; already in = skipped).
* The list filters by group and, with Telegram, by "On Telegram" / "Not on Telegram".
* Viewing needs `customers.view`; changing needs `customers.manage`. Audited (`customer_group.*`).
* When the plan ends, groups and their members are kept but hidden; they come back with Pro.
* API: `GET/POST /customer-groups`, `PUT/DELETE /customer-groups/:id`, `POST /customer-groups/:id/members`,
  `POST /customer-groups/:id/members/remove`, `PUT /customers/:id/groups`; `GET /customers?groupId=&telegram=`.
* Not included yet: prices or discounts by group (later, through promotions).

## Telegram (Pro)

### Connecting the business's bot

* Each business makes its own bot with @BotFather (free) and pastes the token on **Customers → Telegram**.
  Customers then talk to a bot with the business's name and picture, not to a shared app bot.
* On connect the server checks the token (`getMe`) and registers the webhook
  `{APP_URL}/api/v1/telegram/webhook/{organizationId}` with a random secret that Telegram sends back with
  every update (`X-Telegram-Bot-Api-Secret-Token`, compared in constant time; anything else gets 401).
* The token is stored **sealed** (AES-GCM, key derived from the server secret and a purpose string;
  `shared/secret-box.ts`). It never leaves the server.
* Connecting a different bot, or disconnecting, unlinks every customer (their chats belong to the old bot).

### How customers join (opt in)

* **The shop's link** `t.me/<bot>?start=join` (print it, or show it as a QR code at the counter): the bot asks
  the customer to share their phone number with Telegram's button. Only their own number is accepted. It is
  matched to a customer by phone (`+855 12 …` also matches `012 …`); someone new is added as a customer
  (name from Telegram, note "Joined on Telegram").
* **A personal link** from a customer's profile (`t.me/<bot>?start=<code>`) links that customer when they
  press Start. The code is random and single-use.
* `/stop`, or blocking the bot, unlinks them (Telegram tells us; a 403 when sending does too).
* Staff see "On Telegram" on the list and profile, never the chat id.

### Messages

* **Customers → Telegram → New message**: to everyone who joined, or a group (only its linked customers),
  or from a profile to one customer. Up to 4,000 characters, plain text.
* Recipients are fixed when the message is created. The browser then calls `POST /customer-messages/:id/send`
  until nothing is pending: each call sends to at most **25** (a Cloudflare Worker may make only 50 outside
  calls per request on the free plan). When Telegram says slow down (429) the call says how long to wait and
  the browser waits; a message left half sent can be finished from the **Sent** list.
* Customers who blocked the bot or deleted their account are marked not delivered (and unlinked).
* **Sent** lists the last messages with who they went to and delivered / total.
* Permission `customers.message` (Manager, Admin) to connect the bot and send. Audited.

### Receipts

* **Send on Telegram** on a sale (Pro, sale has a customer on Telegram): a plain-text receipt (items,
  options, discount, tax, total, payments, change; riel as `16,000 ៛`, dollars as `$4.50`). Sales reach CRM
  through the `CustomerMessenger` port (no module imports another's internals).
* API: `POST /sales/:id/telegram-receipt` (anyone who can see the sale).

### When the plan ends

The bot stays connected and customers stay linked (so nothing is lost on renewal), but nothing can be sent
and the Telegram page is locked. The webhook keeps answering customers (linking, /stop).

## Tables (migrations `0025`, `0026`)

`customer_groups`, `customer_group_members`, `telegram_bots` (one per business), `customer_messages`,
`customer_message_recipients`; `customers.telegram_chat_id / telegram_linked_at / telegram_link_code`.

## Tests

`apps/api/test/crm-groups-telegram.test.ts` (fake Telegram: linking by code and by phone, a 429, a blocked
customer, receipts, /stop, disconnect) and `e2e/crm-groups-telegram.spec.ts` (groups end to end; Telegram
screens with the browser's calls answered by the test, since the Worker would call the real Telegram).
