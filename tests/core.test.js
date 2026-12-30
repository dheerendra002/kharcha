const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../web/core.js');

const p = (body) => core.parse(body);

test('HDFC UPI to merchant', () => {
  const t = p('Sent Rs.250.00 From HDFC Bank A/C *1234 To SWIGGY On 26/12/26 Ref 436512345678 Not You? Call 18002586161/SMS BLOCK UPI to 7308080808');
  assert.equal(t.direction, 'debit');
  assert.equal(t.amount, 250);
  assert.equal(t.account, '1234');
  assert.equal(t.payee, 'SWIGGY');
  assert.equal(t.ref, '436512345678');
});

test('HDFC UPI to opaque QR', () => {
  const t = p('Sent Rs.40.00 From HDFC Bank A/C *1234 To paytmqr2810050501011abcd@paytm On 26/12/26 Ref 436512345679 Not You?');
  assert.equal(t.payee, 'paytmqr2810050501011abcd@paytm');
  assert.ok(core.isOpaque(t.payee));
});

test('HDFC RuPay credit card UPI', () => {
  const t = p('Rs.120.00 debited from HDFC Bank RuPay Credit Card XX5678 towards UPI to Q871234567@ybl on 25-12-26. UPI Ref 436512345680. Not you?');
  assert.equal(t.direction, 'debit');
  assert.equal(t.account, '5678');
  assert.equal(t.payee, 'Q871234567@ybl');
  assert.equal(t.ref, '436512345680');
});

test('HDFC card UPI "Txn ... At *masked@handle by UPI"', () => {
  const t = p('Txn Rs.45.00 On HDFC Bank Card 5678 At *cnoz@paytm by UPI 436512345690 On 26-12 Not You? Call 18002586161/SMS BLOCK CC 5678 to 7308080808');
  assert.equal(t.direction, 'debit');
  assert.equal(t.amount, 45);
  assert.equal(t.account, '5678');
  assert.equal(t.payee, '*cnoz@paytm');
  const na = p('Txn Rs.300.00 On HDFC Bank Card 5678 At NA by UPI 436512345691 On 26-12 Not You?');
  assert.equal(na.payee, null);
});

test('HDFC card spend', () => {
  const t = p('Spent Rs.1,499.00 On HDFC Bank Card 5678 At AMAZON PAY INDIA On 2026-12-20:14:32:10. Not You?');
  assert.equal(t.amount, 1499);
  assert.equal(t.payee, 'AMAZON PAY INDIA');
});

test('UPI credit', () => {
  const t = p('Rs.5000.00 credited to HDFC Bank A/c XX1234 on 24-12-26 by VPA rahul.sharma@okicici (UPI Ref No 436512345681).');
  assert.equal(t.direction, 'credit');
  assert.equal(t.payee, 'rahul.sharma@okicici');
});

test('SBI UPI without currency symbol', () => {
  const t = p('Dear UPI user A/C X9876 debited by 60.0 on date 26Dec26 trf to RAMESH KIRANA STORE Refno 436512345682. If not u? call 1800111109. -SBI');
  assert.equal(t.amount, 60);
  assert.equal(t.account, '9876');
  assert.equal(t.payee, 'RAMESH KIRANA STORE');
});

test('SBI net banking transfer', () => {
  const t = p('Your A/C XXXXX9876 has a debit by transfer of Rs 1,200.00 on 23/12/26 to BESCOM. Avl Bal Rs 45,210.50 -SBI');
  assert.equal(t.amount, 1200);
  assert.equal(t.payee, 'BESCOM');
});

test('ICICI debit where merchant is "credited" is still a debit', () => {
  const t = p('ICICI Bank Acct XX321 debited for Rs 299.00 on 26-Dec-26; ZOMATO credited. UPI:436512345683. Call 18002662 for dispute.');
  assert.equal(t.direction, 'debit');
  assert.equal(t.payee, 'ZOMATO');
});

test('ICICI card spend', () => {
  const t = p('INR 2,150.00 spent using ICICI Bank Card XX4455 on 22-Dec-26 on BIGBASKET. Avl Limit: INR 1,20,000.00.');
  assert.equal(t.amount, 2150);
  assert.equal(t.payee, 'BIGBASKET');
});

test('Axis UPI P2M multi-line', () => {
  const t = p('INR 150.00 debited\nA/c no. XX1111\n26-12-26, 13:45:10\nUPI/P2M/436512345684/BLINKIT\nNot you? SMS BLOCKUPI Cust ID to 919951860002\nAxis Bank');
  assert.equal(t.account, '1111');
  assert.equal(t.payee, 'BLINKIT');
  assert.equal(t.ref, '436512345684');
});

test('Axis "debited towards X"', () => {
  const t = p('Your A/c has been debited towards Google for INR 179.00 on 20-12-26. abc123@ybl - Axis Bank');
  assert.equal(t.payee, 'Google');
});

test('HDFC account-to-account transfer', () => {
  const t = p('HDFC Bank:Rs. 14000.00 debited from a/c *1234 on 20/12/26 to a/c **9999 (UPI Ref No. 436512345692). Not you?');
  assert.equal(t.payee, 'a/c **9999');
});

test('Kotak UPI', () => {
  const t = p('Sent Rs.80.00 from Kotak Bank AC X2222 to q12345678@ybl on 26-12-26.UPI Ref 436512345685. Not you');
  assert.equal(t.account, '2222');
  assert.equal(t.payee, 'q12345678@ybl');
});

test('ignores non-transactions', () => {
  assert.equal(p('123456 is your OTP for txn of Rs.2,000.00 at AMAZON on HDFC Bank Card 5678. Valid for 5 mins.'), null);
  assert.equal(p('Congratulations! You are eligible for a pre-approved Personal Loan of Rs.5,00,000. Apply now'), null);
  assert.equal(p('Your bill of Rs.12,340.00 for Axis Bank Credit Card XX3333 is due on 05-01-27.'), null);
  assert.equal(p('Dear Customer! Your HDFC Bank Credit Card 5678 bill Total Amt: Rs.12000 will be deducted from your A/C 1234 on 05/DEC/2026.'), null);
  assert.equal(p('Rahul has requested Rs.500 from you via UPI. Pay now.'), null);
  assert.equal(p('Did you reach home?'), null);
});

test('sender to bank; merchants and personal numbers ignored', () => {
  assert.equal(core.bankFromSender('AX-HDFCBK-S'), 'HDFC');
  assert.equal(core.bankFromSender('VM-SBIUPI'), 'SBI');
  assert.equal(core.bankFromSender('JD-SWIGGY-P'), null);
  assert.equal(core.bankFromSender('+919876543210'), null);
});

test('flags unreadable bank-looking messages only', () => {
  assert.ok(core.looksLikeMissedTxn('Transaction of Rs 500 on your A/c XX1234 at ABC'));
  assert.ok(!core.looksLikeMissedTxn('Your OTP is 1234 for Rs 500 debit'));
  assert.ok(!core.looksLikeMissedTxn('Sent Rs.80.00 from Kotak Bank AC X2222 to q1@ybl on 26-12-26'));
  assert.ok(!core.looksLikeMissedTxn('SMS alerts for transactions of Rs 100 and below will be\ndiscontinued. Email alerts will continue.'));
});

const txn = (payee, direction = 'debit', extra = {}) => ({ direction, amount: 100, account: '1234', payee, ref: null, ...extra });
const cat = (payee, labels = {}) => core.classify(txn(payee), labels).category;

test('known merchants, including squashed UPI IDs', () => {
  assert.equal(cat('SWIGGY'), 'Food delivery');
  assert.equal(cat('RAMESH KIRANA STORE'), 'Groceries');
  assert.equal(cat('UBER INDIA'), 'Travel');
  assert.equal(cat('apollopharmacy@icici'), 'Health');
  assert.equal(cat('APOLLO PHARMACIES LTD'), 'Health');
  assert.equal(cat('D MED MULTISPECIAL'), 'Health');
  assert.equal(cat('Hugg Beverages'), 'Food & drinks');
  assert.equal(cat('CRED CLUB'), 'Card bill / self transfer');
  assert.equal(cat('PZHDFCC12345678'), 'Card bill / self transfer');
  assert.equal(cat('GYFTR12345678'), 'Wallet & gift card loads');
  assert.equal(core.classify(txn('apollopharmacy@icici'), {}).name, 'Apollo');
});

test('word boundaries avoid false matches', () => {
  assert.notEqual(cat('COCA COLA AGENCY'), 'Travel'); // OLA
  assert.equal(cat('xyz123456@okaxis'), 'Everyday UPI');
});

test('people detection', () => {
  for (const name of ['K L RAJU', 'Arun P', 'Mr S RAMESH', 'Imran S', 'rahul.sharma@okicici', '9876543210@ybl']) {
    assert.equal(cat(name), 'Transfers to people', name);
  }
  assert.equal(core.classify(txn('SOMEONE', 'debit', { p2a: true }), {}).category, 'Transfers to people');
  assert.equal(cat('q12345678@ybl'), 'Everyday UPI');
  assert.equal(cat('PRAKASH TRADERS'), 'Groceries');
});

test('labels are learned case-insensitively and override wins', () => {
  const labels = { 'q12345678@ybl': { name: 'Chai stall', category: 'Food & drinks' } };
  const c = core.classify(txn('Q12345678@YBL'), labels);
  assert.deepEqual([c.name, c.category, c.source], ['Chai stall', 'Food & drinks', 'learned']);
  assert.equal(core.classify(txn('AMAZON'), {}, 'Gifts & family').category, 'Gifts & family');
  assert.equal(core.classify(txn('rahul@okicici', 'credit'), {}).category, 'Money in');
});

test('UPI app notifications: parse outgoing payments only', () => {
  const n = (title, text) => core.parseUpiNotification({ time: 0, pkg: 'x', title, text });
  assert.deepEqual(n('₹45 paid to Apollo Pharmacy', 'Payment successful'), { time: 0, amount: 45, name: 'Apollo Pharmacy' });
  assert.equal(n('Payment successful', 'Paid ₹120 to Sri Sai Medicals using HDFC Bank').name, 'Sri Sai Medicals');
  assert.equal(n('Sent ₹500 to Rahul Sharma', null).name, 'Rahul Sharma');
  assert.equal(n('Payment of ₹80 to Chai Point was successful', null).name, 'Chai Point');
  assert.equal(n('Received ₹500 from Rahul', 'Credited to your account'), null);
  assert.equal(n('You won a scratch card', 'Get ₹10 cashback'), null);
});

test('notification names fill in bank-masked payees and are remembered', () => {
  const t0 = Date.UTC(2026, 11, 26, 10, 0);
  const sms = [
    { id: 1, address: 'AX-HDFCBK-S', date: t0, body: 'Txn Rs.45.00 On HDFC Bank Card 5678 At *cnoz@paytm by UPI 436512345690 On 26-12 Not You?' },
    { id: 2, address: 'AX-HDFCBK-S', date: t0 + 864e5, body: 'Txn Rs.60.00 On HDFC Bank Card 5678 At *cnoz@paytm by UPI 436512345691 On 27-12 Not You?' },
    { id: 3, address: 'AX-HDFCBK-S', date: t0 + 2 * 864e5, body: 'Txn Rs.99.00 On HDFC Bank Card 5678 At *zzzz@ybl by UPI 436512345693 On 28-12 Not You?' },
  ];
  const notifications = [
    { time: t0 - 60e3, pkg: 'com.phonepe.app', title: 'Paid ₹45 to Apollo Pharmacy', text: '' },
    { time: t0 + 2 * 864e5 + 3 * 36e5, pkg: 'com.phonepe.app', title: 'Paid ₹99 to Late Shop', text: '' }, // too late
  ];
  const r = core.buildTransactions(sms, {}, {}, { notifications });
  const byId = Object.fromEntries(r.txns.map((t) => [t.id, t]));
  assert.equal(byId[1].name, 'Apollo Pharmacy');
  assert.equal(byId[1].category, 'Health');
  assert.equal(byId[1].source, 'upi-app');
  assert.equal(byId[2].name, 'Apollo Pharmacy'); // same masked payee, no notification of its own
  assert.equal(byId[3].category, 'Everyday UPI');
  assert.deepEqual(r.newHints, { '*cnoz@paytm': 'Apollo Pharmacy' });
});

test('duplicate alerts with the same UPI ref are counted once', () => {
  const body = 'Sent Rs.250.00 From HDFC Bank A/C *1234 To SWIGGY On 26/12/26 Ref 436512345678 Not You?';
  const r = core.buildTransactions([
    { id: 1, address: 'AX-HDFCBK-S', date: 2, body },
    { id: 2, address: 'VM-HDFCBK-S', date: 1, body },
  ], {}, {});
  assert.equal(r.txns.length, 1);
});

test('bank-masked payees are treated as opaque IDs', () => {
  assert.ok(core.isOpaque('*onto@cashfreensdlpb'));
  assert.equal(core.classify(txn('*cnoz@paytm'), {}).name, '*cnoz@paytm');
  assert.equal(core.classify(txn('*cnoz@paytm'), {}).category, 'Everyday UPI');
  assert.equal(core.classify(txn('*cnoz@paytm'), {}).source, 'auto');
});

test('gift card / wallet loads are not spending; spending from the balance is', () => {
  const load = core.buildTransactions([{ id: 1, address: 'AX-HDFCBK-S', date: 1, body: 'Spent Rs.10000 On HDFC Bank Card 5678 At GYFTR10000001 On 2026-12-05:10:00:00.Not You?' }], {}, {}).txns[0];
  assert.equal(load.category, 'Wallet & gift card loads');
  assert.ok(core.NOT_SPENDING.has(load.category));

  const r = core.buildTransactions([{ id: 2, address: 'VM-QCAMZN-S', date: 2, body: 'Payment of Rs 349.00 using Apay balance is successful at A.in. Updated balance is Rs 9769.00. If not u? Pls call 18001234567 - SMS via Pine Labs' }], {}, {});
  const spend = r.txns[0];
  assert.deepEqual([spend.direction, spend.amount, spend.name, spend.category, spend.bank], ['debit', 349, 'Amazon', 'Shopping', 'Amazon Pay']);
  assert.deepEqual(core.walletBalances(r.txns), { 'Amazon Pay balance': { balance: 9769, date: 2, source: 'sms' } });
});

test('contacts: people you know are transfers, strangers are everyday UPI spends', () => {
  const contacts = core.contactIndex([{ name: 'Raju Landlord', phones: ['9876500000'] }, { name: 'Amma', phones: ['9123400000'] }]);
  const c = (payee) => core.classify(txn(payee), {}, null, null, contacts);
  assert.equal(c('K L RAJU').category, 'Transfers to people');
  assert.equal(c('K L RAJU').source, 'contact');
  assert.equal(c('9123400000@ybl').category, 'Transfers to people');
  assert.equal(c('Arun P').category, 'Everyday UPI');
  assert.equal(c('SWIGGY').category, 'Food delivery');
  // labels still win
  assert.equal(core.classify(txn('K L RAJU'), { 'k l raju': { name: 'Rent', category: 'Rent' } }, null, null, contacts).category, 'Rent');
});

test('Axis IMPS payee on its own line', () => {
  const t = core.parse('Debit INR 25000.00\nAxis Bank A/c XX1111\n20-12-26 10:00:00\nIMPS/P2A/123456789012/MEENA\nWhatsApp BAL to 9999999999\nNot You? SMS BLOCKALL CustID to 919951860002');
  assert.equal(t.payee, 'MEENA');
  assert.equal(t.amount, 25000);
});

test('learner: copies your labelling habits to similar unknown payments', () => {
  const day = (d, h) => Date.UTC(2026, 11, d, h - 5, 30); // IST hour
  const mk = (id, payee, amount, d, h) => ({ id, address: 'AX-HDFCBK-S', date: day(d, h),
    body: `Txn Rs.${amount}.00 On HDFC Bank Card 5678 At ${payee} by UPI 4365123456${String(id).padStart(2, '0')} On ${d}-12 Not You?` });
  const sms = [
    mk(1, '*aaaa@paytm', 20, 1, 9), mk(2, '*bbbb@paytm', 30, 2, 8), mk(3, '*cccc@paytm', 25, 3, 10),
    mk(4, '*dddd@ybl', 4000, 4, 15), mk(5, '*eeee@ybl', 3500, 5, 14),
    mk(6, '*ffff@paytm', 22, 6, 9), // unlabelled, looks like the morning chai payments
  ];
  const overrides = { 1: 'Food & drinks', 2: 'Food & drinks', 3: 'Food & drinks', 4: 'Shopping', 5: 'Shopping' };
  const byId = Object.fromEntries(core.buildTransactions(sms, {}, overrides).txns.map((t) => [t.id, t]));
  assert.equal(byId[6].category, 'Food & drinks');
  assert.equal(byId[6].source, 'guess');
  // not enough examples -> stays Everyday UPI
  const none = core.buildTransactions([sms[5]], {}, {}).txns[0];
  assert.equal(none.source, 'auto');
});

test('AI: only named business payees are sent; answers are reused', () => {
  const t = (payee) => ({ direction: 'debit', amount: 100, payee, source: 'auto' });
  const c = core.aiCandidates([t('ZORBA AGENCIES PVT LTD'), t('*cnoz@paytm'), t('q123456@ybl'), t('Arun P'), t('9876543210@ybl'), t('srilakshmienterprises@okicici'), t('FAIZAN'), t('noreal'), { ...t('MEENA DEVI'), p2a: true }], {});
  assert.deepEqual(c.map((x) => x.name), ['ZORBA AGENCIES PVT LTD']); // personal-looking UPI IDs are never sent
  const ai = { 'zorba agencies pvt ltd': { category: 'Food & drinks', merchant: 'Zorba Cafe' } };
  const r = core.classify({ direction: 'debit', amount: 100, payee: 'ZORBA AGENCIES PVT LTD' }, {}, null, null, null, ai);
  assert.deepEqual([r.name, r.category, r.source], ['Zorba Cafe', 'Food & drinks', 'ai']);
});

test('HDFC card UPI with payee and "by UPI" on separate lines', () => {
  const t = core.parse('Txn Rs.45.00\nOn HDFC Bank Card 5678\nAt *cnoz@paytm \nby UPI 436512345690\nOn 26-12\nNot You?\nCall 18002586161/SMS BLOCK CC 5678 to 7308080808');
  assert.equal(t.payee, '*cnoz@paytm');
  assert.equal(t.amount, 45);
});

test('categories picked from a spend notification attach to the matching SMS', () => {
  const T = 1_700_000_000_000;
  const txns = [
    { id: 1, date: T, direction: 'debit', amount: 450 },
    { id: 2, date: T + 60_000, direction: 'debit', amount: 450 },
    { id: 3, date: T, direction: 'credit', amount: 99 },
  ];
  const m = core.matchQuickLabels(txns, [
    { id: 'a', time: T + 50_000, amount: 450, category: 'Health' },
    { id: 'b', time: T + 10_000, amount: 450, category: 'Groceries' },
    { id: 'c', time: T, amount: 99, category: 'Shopping' },
    { id: 'd', time: T + 3_600_000, amount: 450, category: 'Rent' },
  ]);
  assert.deepEqual(m, [{ id: 'a', txnId: 2, category: 'Health' }, { id: 'b', txnId: 1, category: 'Groceries' }]);
  assert.equal(core.quickKey('Apollo Pharmacy*'), 'apollopharmacy');
});

test('learner does not move every unknown payment into one labelled payee\'s category', () => {
  const T = 1_700_000_000_000;
  const sms = [];
  for (let i = 0; i < 8; i++) sms.push({ id: i, address: 'VM-HDFCBK', date: T + i * 1e6, body: `Sent Rs.50000.00\nFrom HDFC Bank A/C *1234\nTo ASHA VERMA\nOn 03/11/26\nRef 63352425${6610 + i}` });
  sms.push({ id: 99, address: 'VM-HDFCBK', date: T + 9e6, body: 'Txn Rs.45.00\nOn HDFC Bank Card 5678\nAt *cnoz@paytm \nby UPI 436512345690\nOn 26-12' });
  const { txns } = core.buildTransactions(sms, { 'asha verma': { name: 'Asha Verma', category: 'Card bill / self transfer' } }, {});
  assert.equal(txns.find((t) => t.id === 99).category, 'Everyday UPI');
});

test('wallet balance is the last stated one (no arithmetic); a typed balance wins when newer', () => {
  const T = Date.parse('2026-12-03T03:01:00Z');
  const sms = [
    { id: 1, address: 'VA-QCAMZN-S', date: T, body: 'Payment of Rs 304.00 using Apay balance is successful at  A.in. Latest balance is Rs 2912.95. If not u? Pls call 1800 - SMS via Pine Labs' },
    { id: 2, address: 'JM-HDFCBK-S', date: T + 15 * 864e5, body: 'Rs.10000 spent on HDFC Bank Card x5678 at GYFTR10000001 on 2026-12-18:17:19:13.Not U? To Block & Reissue Call 18002586161/SMS BLOCK CC 5678 to 7308080808' },
  ];
  const { txns } = core.buildTransactions(sms, {}, {});
  assert.deepEqual(core.walletBalances(txns)['Amazon Pay balance'], { balance: 2912.95, date: T, source: 'sms' });
  const typed = core.walletBalances(txns, { 'Amazon Pay balance': { balance: 7000, date: T + 20 * 864e5 } })['Amazon Pay balance'];
  assert.deepEqual([typed.balance, typed.source], [7000, 'manual']);
});

test('Scapia (Federal) card spends are read; Swiggy Instamart is groceries, Swiggy food is food delivery', () => {
  const T = 1_700_000_000_000;
  const { txns } = core.buildTransactions([
    { id: 1, address: 'VM-FEDSCP-S', date: T, body: 'Hi! Your txn of ₹125.00 at Udupi Veg Restaurant on your Scapia Federal RuPay credit card was successful. Not you? Go to Scapia support' },
    { id: 2, address: 'VM-HDFCBK-S', date: T + 1e6, body: 'Sent Rs.173.00\nFrom HDFC Bank A/C *1234\nTo SWIGGY INSTAMART PRIVATE \nOn 20/09/26\nRef 123456789012' },
    { id: 3, address: 'VM-HDFCBK-S', date: T + 2e6, body: 'Sent Rs.216.00\nFrom HDFC Bank A/C *1234\nTo CREDPAYSWIGGY1\nOn 15/03/26\nRef 123456789013' },
  ], {}, {});
  const by = Object.fromEntries(txns.map((t) => [t.id, t]));
  assert.deepEqual([by[1].amount, by[1].bank, by[1].category], [125, 'Scapia (Federal)', 'Food & drinks']);
  assert.equal(by[2].category, 'Groceries');
  assert.equal(by[3].category, 'Food delivery');
  // A card spend at a shop named after a person is still a shop
  const shop = core.buildTransactions([{ id: 9, address: 'VM-FEDSCP-S', date: T, body: 'Hi! Your txn of ₹140.00 at Deveramma on your Scapia Federal RuPay credit card was successful.' }], {}, {}).txns[0];
  assert.equal(shop.category, 'Everyday UPI');
});

test('Amazon Pay payment emails (via the Gmail notification) add payments that had no SMS, without double counting', () => {
  const T = 1_800_000_000_000;
  const gm = (time, title, text) => ({ time, pkg: 'com.google.android.gm', title, text });
  const sms = [{ id: 1, address: 'VM-HDFCBK-S', date: T, body: 'Txn Rs.251.00 On HDFC Bank Card 5678 At *ecom@axb  by UPI 123456789012 On 05-12 Not You?' }];
  const notifications = [
    gm(T + 60_000, 'Amazon Pay', 'Payment of ₹251.00 to Only Retail is successful'),           // same payment as the SMS: names it
    gm(T + 3_600_000, 'Amazon Pay', 'Payment of ₹190.00 to Rapido was successful'),           // no SMS: new payment
    gm(T + 3_600_000, 'Amazon Pay', 'Payment of ₹190.00 to Rapido was successful'),           // same email notified twice
    gm(T + 7_200_000, 'Amazon.in', 'Refund of ₹499 credited to your Amazon Pay balance'),     // not spending
    gm(T + 7_300_000, 'Amazon.in', 'Your order of ₹1,299 has been shipped'),                  // not a payment
    gm(T + 7_400_000, 'Amazon Pay', '₹2,000 added to your Amazon Pay balance successfully'),  // top-up, not spending
    gm(T + 7_500_000, 'Swiggy', 'Payment of ₹300 successful'),                                // not Amazon
  ];
  const { txns } = core.buildTransactions(sms, {}, {}, { notifications });
  const debits = txns.filter((t) => t.direction === 'debit');
  assert.equal(debits.length, 2);
  assert.equal(debits.find((t) => t.id === 1).upiName, 'Only Retail');
  const mail = debits.find((t) => t.viaEmail);
  assert.deepEqual([mail.amount, mail.name, mail.category, mail.bank], [190, 'Rapido', 'Travel', 'Amazon Pay (email)']);
});
