#!/bin/sh
# Copies inbox SMS from the USB-connected phone into private/sms.json (business senders only).
set -e
cd "$(dirname "$0")/.."
mkdir -p private && chmod 700 private
adb shell content query --uri content://sms/inbox --projection _id:address:date:body > private/raw_inbox.txt
node -e '
const fs=require("fs");
const rows=fs.readFileSync("private/raw_inbox.txt","utf8").split(/\n(?=Row: \d+ _id=)/);
const out=[];
for(const r of rows){const m=r.match(/^Row: \d+ _id=(\d+), address=(.*?), date=(\d+), body=([\s\S]*)$/);
  if(m&&/[A-Za-z]/.test(m[2])) out.push({id:+m[1],address:m[2],date:+m[3],body:m[4].replace(/\n$/,"")});}
fs.writeFileSync("private/sms.json",JSON.stringify(out)); console.log("Saved",out.length,"SMS to private/sms.json");'
rm private/raw_inbox.txt && chmod 600 private/sms.json
