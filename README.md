# Kharcha – private SMS expense tracker

- `web/` – the app (UI + `core.js` SMS reader). Same code runs in the browser preview and on the phone.
- `android/` – thin Android wrapper (WebView + SMS / UPI-notification bridge).
- `tests/` – reader tests: `node --test tests/core.test.js`
- `private/` – your SMS copied from the phone (never committed, never uploaded).

## Preview in the browser
    node preview/server.js        # then open http://localhost:5173

Refresh SMS from the phone (USB debugging on):
    preview/pull-sms.sh

## Build & install on the phone
    cd android && JAVA_HOME=/opt/homebrew/opt/openjdk@17 ~/.local/gradle-8.10.2/bin/gradle assembleDebug
    adb install -r app/build/outputs/apk/debug/app-debug.apk

## Categorisation
1. Your labels / fixes (always win)
2. Built-in merchant list, UPI app notification names, Gemini answers (optional, business names only)
3. Learned from your labels (on-device)
4. Otherwise "Everyday UPI" – big ones show up in the Review tab
