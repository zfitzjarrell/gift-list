# Gift List (PWA)

A gift-list app you install on an Android phone. It shows up in the Share menu, so links and screenshots can go straight from Google Messages or Gmail into the list.

## Host it (it needs HTTPS)
This is a set of static files with no backend. Gifts are saved on the phone itself (IndexedDB).

**Option A: GitHub Pages**
1. Create a repo, upload all of these files to its root, and push.
2. Go to Settings → Pages → Deploy from branch → `main` / root.
3. Open `https://<you>.github.io/<repo>/` on the phone.

**Option B: Coolify on the home lab**
Deploy it as a static site (Nixpacks/static or an nginx image). The phone has to reach it over HTTPS, for example
through `tailscale serve --https=443 http://localhost:<port>` and then the `*.ts.net` URL.

## Install on the phone
1. Open the URL in **Chrome**.
2. Tap ⋮ → **Add to Home screen** → **Install**.
3. Open the app once. After that, **Gift List** shows up in the Android share sheet.
   (If it's hidden, tap "More" in the share sheet. You can long-press it there to pin it.)

## Use it
- **Google Messages:** long-press the message or picture → Share → Gift List.
- **Gmail:** long-press a link → Share link → Gift List. For screenshots, share the image from Gallery.
- Choose who it's **For** and the occasion (**Holiday** / **Birthday** / **Just asked**), then tap Save.
  The app remembers your last choice.
- Tap ✓ on an item to mark it bought. Use the ✓ button at the top to show or hide bought items.
- To make a backup, go to ⚙ → Export backup. Do this now and then, because the data only lives on the phone.
