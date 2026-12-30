<div align="center">

# ₹ Kharcha

**Know where your money goes, without handing your bank messages to anyone.**

Kharcha (खर्चा, "spending") is a private expense tracker for Android that builds itself from the bank and UPI SMS already on your phone.
No sign-up, no bank login, no typing in every chai and auto ride.

`Android 8+` · `Indian banks, cards & UPI` · `On-device by default` · `Optional Gemini AI insights`

<table>
  <tr>
    <td align="center"><img src="docs/screenshots/overview.png" width="230" alt="Overview: this month's spend, pace vs average and monthly chart"><br><sub><b>Your month at a glance</b></sub></td>
    <td align="center"><img src="docs/screenshots/categories.png" width="230" alt="Where the money went, by category"><br><sub><b>Where it went</b></sub></td>
    <td align="center"><img src="docs/screenshots/insights.png" width="230" alt="Insights and AI suggestions"><br><sub><b>Insights & AI tips</b></sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshots/transactions.png" width="230" alt="Transactions filtered by category with a day-by-day chart"><br><sub><b>Drill into any day</b></sub></td>
    <td align="center"><img src="docs/screenshots/edit.png" width="230" alt="Change a payment's category"><br><sub><b>One-tap fixes</b></sub></td>
    <td align="center"><img src="docs/screenshots/review.png" width="230" alt="Review only the big payments"><br><sub><b>Review just the big ones</b></sub></td>
  </tr>
</table>

<sub>Screenshots use made-up demo data.</sub>

</div>

---

## Why Kharcha?

Your bank texts you every time you pay: every UPI payment, card swipe and ATM withdrawal. So your phone already holds a record of almost everything you spend. But hundreds of scattered SMS don't tell you where the month's money actually went.

Popular finance apps can fix that, but they usually upload your SMS or link your bank account to their servers. Kharcha does all the reading, sorting and charting **on your phone**. AI tips are an extra you choose to switch on.

## How it works

<p align="center"><img src="docs/how-it-works.svg" width="900" alt="How Kharcha works: bank and UPI SMS are read, sorted into categories and charted on your phone; Google Gemini is optional and only receives spending summaries"></p>

Everything in the green box happens on your phone. The dashed purple line is the only way anything leaves, and only if you add a Gemini key.

## What it does

- 📩 **Reads your bank SMS automatically:** HDFC, ICICI, SBI, Axis, Kotak and 40+ other banks, credit cards, UPI and Amazon Pay.
- 🏷️ **Sorts every payment into categories:** groceries, food, travel, rent, shopping, bills, health and more, plus your own categories.
- 🔔 **Asks you right after you pay:** a notification with three category buttons appears when a payment SMS arrives. One tap and it's sorted.
- 📧 **Catches Amazon Pay payments that never send an SMS.** Amazon emails you instead, and Kharcha reads that email's Gmail notification on the phone (never your inbox). Other emails are ignored and never stored.
- 📲 **Finds real names behind hidden UPI IDs.** It matches GPay/PhonePe payment notifications, so `*cnoz@paytm` becomes "Apollo Pharmacy".
- 🧠 **Learns from you.** Label a payee once and every past and future payment to them follows. Similar unknown payments are guessed for you.
- 📊 **Shows where it went:**
  - monthly totals that turn amber or red when you're running ahead of your 3-month average;
  - a month-by-month chart;
  - a tappable category donut;
  - a day-by-day chart you can drill into.
- 👛 **Doesn't count money twice.** Self transfers, credit card bill payments, investments and gift-card top-ups (e.g. Amazon Pay) are kept out of spending. Purchases made with that balance are counted when they happen.
- ↩️ **Easy fixes:** quick Review of only the big payments, Undo after every change, and backup/restore of your labels.

## What it tracks

| | |
|---|---|
| **Spending** | UPI payments, debit & credit card spends, net banking, IMPS/NEFT transfers, ATM cash |
| **Categories** | 20+ built-in (Groceries, Food & drinks, Travel, Rent, Bills, Health, Shopping…) and any you add |
| **People vs shops** | Transfers to people kept apart from everyday UPI spends at shops and stalls |
| **Trends** | This month vs last month and your 3-month average, biggest category, biggest day, daily average |
| **Wallets** | Amazon Pay balance (from Amazon's own SMS) and gift-card loads |
| **Kept out of spending** | Money in, self transfers, card bill payments, investments (optional), wallet top-ups |

## 🔒 Private by design: your SMS stay on your phone

Kharcha has no server, no account and no analytics. **With AI off (the default), nothing leaves your phone.**

- SMS are read **on the phone** and are never uploaded or copied anywhere, even with AI on.
- From Gmail it only notices **notifications for Amazon payment emails**; it never opens your mailbox, and every other email is ignored.
- Labels, categories and settings live in the app's private storage.
- Android cloud backup is **turned off** for the app.
- The app can only talk to one website, Google Gemini, and only after you add your own key.
- Uninstall the app and everything is gone.

**If you turn AI on**, some spending summaries are sent to Google Gemini (see below). That's your choice, and you can turn it off any time.

## ✨ AI insights (optional)

Add a free [Google Gemini API key](https://aistudio.google.com/api-keys) in Settings to unlock:

- **Personal spending tips:** where your money went this month, what changed since last month, and practical ways to cut back.
- **Smarter sorting** of unfamiliar shop names (e.g. "MAGENTA ENTERPRISES" → Groceries).

**What gets sent to Google, and only when AI is on:**

| Feature | Sent | Never sent |
|---|---|---|
| Spending tips (only when you tap *Get AI suggestions*) | The month's total, category totals vs your 3-month average, counts of small and UPI payments, and up to 8 shop names with what you spent at each that month | SMS text, account or card numbers, UPI IDs, references, people's names, individual payments |
| Sorting unfamiliar shops | Business payee names only | Amounts, dates and everything above |

Remove the key in Settings and nothing is sent again; everything else keeps working.

> On Gemini's free tier, Google may use what you send to improve its products.

## Screens

- **Overview:** this month's spend, pace vs average, Amazon Pay balance, biggest category, charts, AI insights.
- **Transactions:** search, filter by category, day-by-day chart, sort by amount or date.
- **Review:** the few big auto-sorted payments worth a glance, with a ✓ to confirm.
- **Settings:** spend alerts, UPI notification names, AI key, history length, label backup.

---

## For developers

Kharcha is one small web app that runs in two places:

```
web/        The app: UI (app.js) + SMS reader & categoriser (core.js)
android/    Thin Android wrapper: WebView, SMS access, spend alerts, UPI-notification listener
preview/    Local preview server: try the app in your browser on real SMS before installing
tests/      Reader & categoriser tests
private/    Your SMS copied from the phone for preview (git-ignored, never committed)
```

**Try it in the browser first**

```bash
preview/pull-sms.sh          # copy SMS from a USB-connected phone (USB debugging on)
node preview/server.js       # open http://localhost:5173
```

Without `pull-sms.sh`, the preview uses built-in sample messages.

**Demo data (used for the screenshots)**

```bash
node preview/make-demo-data.js                     # writes made-up SMS to demo/sms.json
DATA_DIR=demo PORT=5181 node preview/server.js     # open http://localhost:5181
```

**Build & install on the phone**

```bash
cd android
JAVA_HOME=/opt/homebrew/opt/openjdk@17 gradle assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

Install with `adb`: Play Protect may block SMS-reading apps installed from a browser download. Keep `~/.android/debug.keystore` safe; updates must be signed with the same key.

**Tests**

```bash
node --test tests/core.test.js           # SMS parsing & categorisation
cd android && gradle testDebugUnitTest   # spend-alert SMS parsing
```

**How a payment gets its category** (first match wins)

1. Your own fixes and payee labels
2. Built-in rules for card bills, wallet loads and known merchants
3. Names from GPay/PhonePe notifications, and Gemini answers (if on)
4. On-device learner trained on your labels
5. People vs shops: transfers to people, or **Everyday UPI**. The big ones appear in Review.
