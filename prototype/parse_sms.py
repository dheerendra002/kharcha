"""Prototype: parse Indian bank/UPI SMS into transactions. Logic will be ported to the Android app."""
import json, re, sys
from pathlib import Path

IGNORE = re.compile(r"\bOTP\b|pre-approved|eligible for|apply now|is due on|bill of|minimum due", re.I)
AMOUNT = re.compile(r"(?:Rs\.?|INR)\s*([\d,]+(?:\.\d+)?)|debited by\s*([\d,]+(?:\.\d+)?)", re.I)
ACCOUNT = re.compile(r"(?:A/c(?: no\.)?|AC|Acct|Card)\s*(?:XX|X+|\*)?\s*(\d{3,4})\b", re.I)
REF = re.compile(r"\b(\d{12})\b")
DEBIT = re.compile(r"\b(debited|sent|spent|debit by|paid)\b", re.I)
CREDIT = re.compile(r"\bcredited to\b|\breceived\b", re.I)

PAYEE_PATTERNS = [
    r"UPI/P2M/\d+/([A-Z0-9 &.]+?)(?:\s+Not you|$)",
    r"by VPA (\S+@\S+?)[\s(]",
    r"towards UPI to (\S+@\S+)",
    r"trf to (.+?) Refno",
    r"; (.+?) credited",
    r"\bTo (.+?) On\b",
    r"\bto (\S+@\S+?)\s+on\b",
    r"\bto (.+?)\. Avl",
    r"\bAt (.+?) On\b",
    r"\bon ([A-Z][A-Z0-9 ]+)\. Avl",
]

# Known merchants -> category; matched as substrings of the payee
MERCHANTS = {
    "SWIGGY": "Food delivery", "ZOMATO": "Food delivery", "BLINKIT": "Groceries",
    "BIGBASKET": "Groceries", "ZEPTO": "Groceries", "AMAZON": "Shopping",
    "FLIPKART": "Shopping", "UBER": "Travel", "OLA": "Travel", "BESCOM": "Bills & utilities",
    "KIRANA": "Groceries",
}
OPAQUE_VPA = re.compile(r"^(q\d+@ybl|paytmqr\w+@paytm|\w*bharatpe\w*@\w+|\d{10}@\w+)$", re.I)


def parse(sender: str, body: str):
    if IGNORE.search(body):
        return None
    m = AMOUNT.search(body)
    if not m:
        return None
    amount = float((m.group(1) or m.group(2)).replace(",", ""))
    if DEBIT.search(body):
        direction = "debit"
    elif CREDIT.search(body):
        direction = "credit"
    else:
        return None
    payee = None
    for p in PAYEE_PATTERNS:
        pm = re.search(p, body)
        if pm:
            payee = pm.group(1).strip()
            break
    acct = ACCOUNT.search(body)
    ref = REF.search(body)
    return {
        "sender": sender, "direction": direction, "amount": amount,
        "account": f"xx{acct.group(1)[-4:]}" if acct else "?",
        "payee": payee or "?", "ref": ref.group(1) if ref else None,
    }


def categorise(txn, labels):
    payee = txn["payee"]
    if payee.lower() in labels:
        name, cat = labels[payee.lower()]
        return name, cat, "learned"
    for key, cat in MERCHANTS.items():
        if key in payee.upper():
            return payee.title() if "@" not in payee else key.title(), cat, "known merchant"
    if txn["direction"] == "credit":
        return payee, "Income / transfer in", "rule"
    if OPAQUE_VPA.match(payee):
        return payee, "?", "ASK USER (opaque UPI ID)"
    return payee, "?", "ASK USER"


def main():
    samples = Path(sys.argv[1]).read_text().strip().splitlines()
    labels_path = Path(sys.argv[2]) if len(sys.argv) > 2 else None
    labels = json.loads(labels_path.read_text()) if labels_path and labels_path.exists() else {}
    labels = {k.lower(): v for k, v in labels.items()}

    print(f"{'Bank':7} {'Type':6} {'Amount':>9}  {'Acct':7} {'Payee':32} {'Category':20} How")
    ignored = 0
    for line in samples:
        sender, body = line.split("|", 1)
        t = parse(sender, body)
        if not t:
            ignored += 1
            continue
        name, cat, how = categorise(t, labels)
        print(f"{sender:7} {t['direction']:6} {t['amount']:>9,.2f}  {t['account']:7} {name[:32]:32} {cat:20} {how}")
    print(f"\nIgnored (OTP / promo / bill reminder / personal): {ignored}")


if __name__ == "__main__":
    main()
