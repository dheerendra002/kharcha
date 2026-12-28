// Writes made-up bank SMS for a fictional person to demo/sms.json (used for the README screenshots).
// Run: node preview/make-demo-data.js && DATA_DIR=demo PORT=5180 node preview/server.js
const fs = require('fs');
const path = require('path');

let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const between = (a, b) => Math.round(a + rnd() * (b - a));

const DAY = 864e5;
const now = new Date();
const out = [];
let id = 1;
let ref = 400000000000;
const dmy = (d) => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getFullYear()).slice(2)}`;
const dash = (d) => `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getFullYear()).slice(2)}`;

function add(date, address, body) { if (date <= now) out.push({ id: id++, address, date: +date, body }); }
const upi = (d, amt, to) => add(d, 'VM-HDFCBK-S', `Sent Rs.${amt.toFixed(2)}\nFrom HDFC Bank A/C *4321\nTo ${to}\nOn ${dmy(d)}\nRef ${ref++}\nNot You?\nCall 18002586161/SMS BLOCK UPI to 7308080808`);
const card = (d, amt, at) => add(d, 'AX-HDFCBK-S', `Txn Rs.${amt.toFixed(2)}\nOn HDFC Bank Card 8765\nAt ${at}\nby UPI ${ref++}\nOn ${dash(d)}\nNot You?\nCall 18002586161/SMS BLOCK CC 8765 to 7308080808`);
const axis = (d, amt, to) => add(d, 'AD-AXISBK-S', `INR ${amt.toFixed(2)} debited\nA/c no. XX2468\n${dash(d)}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:00\nUPI/P2M/${ref++}/${to}\nNot you? SMS BLOCKUPI Cust ID to 919951860002\nAxis Bank`);

const at = (y, m, day, h) => new Date(y, m, day, h, between(0, 59));

// Six months, oldest first; spending eases off in recent months so the trend looks healthy
for (let back = 5; back >= 0; back--) {
  const ref0 = new Date(now.getFullYear(), now.getMonth() - back, 1);
  const y = ref0.getFullYear(), m = ref0.getMonth();
  const days = back === 0 ? now.getDate() : new Date(y, m + 1, 0).getDate();
  const ease = 1 - (5 - back) * 0.04;

  add(at(y, m, 1, 10), 'JM-HDFCBK-S', `Update! INR 1,45,000.00 deposited in HDFC Bank A/c XX4321 on ${dash(at(y, m, 1, 10))} for NEFT Cr-ACME SOFTWARE PVT LTD-SALARY. Avl bal INR 2,10,512.00`);
  if (days >= 2) upi(at(y, m, 2, 9), 32000, 'GREENVIEW RENTALS');
  if (days >= 5) upi(at(y, m, 5, 11), 10000, 'GROWW MUTUAL FUND SIP');
  if (days >= 7) upi(at(y, m, 7, 19), between(1100, 1900), 'BESCOM ELECTRICITY');
  if (days >= 8) upi(at(y, m, 8, 20), 799, 'AIRTEL BROADBAND');
  if (days >= 10) card(at(y, m, 10, 21), 649, 'netflix@hdfcbank');
  if (days >= 12) upi(at(y, m, 12, 14), between(18000, 26000), 'HDFC CREDIT CARD PAYMENT');

  for (let d = 1; d <= days; d++) {
    if (rnd() < 0.55) upi(at(y, m, d, 20), Math.round(between(220, 780) * ease), pick(['SWIGGY', 'ZOMATO']));
    if (rnd() < 0.35) upi(at(y, m, d, 18), Math.round(between(300, 1400) * ease), pick(['BLINKIT', 'ZEPTO MARKETPLACE', 'BIGBASKET']));
    if (rnd() < 0.40) axis(at(y, m, d, 9), between(15, 90), pick(['SRI GANESH TEA STALL', 'Q1234567', 'paytmqr2810ab']));
    if (rnd() < 0.30) upi(at(y, m, d, 8), Math.round(between(150, 520) * ease), pick(['UBER INDIA', 'OLA CABS', 'RAPIDO']));
    if (rnd() < 0.10) card(at(y, m, d, 13), between(90, 450), pick(['*mx4k@paytm', '*b7qe@ybl']));
    if (rnd() < 0.08) upi(at(y, m, d, 16), Math.round(between(800, 4500) * ease), pick(['AMAZON PAY INDIA', 'FLIPKART INTERNET', 'MYNTRA DESIGNS']));
    if (rnd() < 0.05) upi(at(y, m, d, 12), between(250, 1800), 'APOLLO PHARMACY');
    if (rnd() < 0.05) upi(at(y, m, d, 17), between(300, 900), pick(['STARBUCKS COFFEE', 'CHAAYOS CAFE']));
    if (rnd() < 0.03) upi(at(y, m, d, 19), between(1500, 5000), pick(['RAHUL MEHTA', 'PRIYA NAIR']));
    if (rnd() < 0.025) upi(at(y, m, d, 11), between(2500, 3500), 'INDIAN OIL PETROL PUMP');
  }
  if (back === 2) { upi(at(y, m, 14, 15), 8450, 'MAKEMYTRIP INDIA'); upi(at(y, m, 15, 9), 2400, 'IRCTC'); }
  if (back === 1) upi(at(y, m, 20, 18), 3200, 'PVR CINEMAS');
}
// Amazon Pay balance message
const last = new Date(now - 2 * DAY);
add(last, 'VA-QCAMZN-S', `Payment of Rs 349.00 using Apay balance is successful at A.in. Latest balance is Rs 1,850.00. If not u? Pls call 18004193242 - SMS via Pine Labs`);

const dir = path.join(__dirname, '..', 'demo');
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'sms.json'), JSON.stringify(out.sort((a, b) => b.date - a.date)));
console.log(`Wrote ${out.length} made-up SMS to demo/sms.json`);
