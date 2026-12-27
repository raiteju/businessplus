# BusinessPlus — mobile app

Expo SDK 58 app (React Native, Expo Router with typed routes) for customers and
providers. It talks to the same API as the website (`/api/v1`) and has the same
features; the admin console stays web-only.

## Run it

From the repo root:

```bash
npm install
npm run start --workspace=apps/mobile -- --clear
```

Scan the QR code with **Expo Go**. Press `r` in the terminal to reload the app.

## Environment (`apps/mobile/.env.local`)

| Variable | Purpose |
|---|---|
| `EXPO_PUBLIC_API_URL` | API base URL the phone can reach (local: an ngrok tunnel to port 5000; production: `https://businessplus-api.onrender.com`) |
| `EXPO_PUBLIC_CLOUDINARY_CLOUD_NAME` | Cloudinary cloud for image URLs |
| `EXPO_PUBLIC_WEB_URL` | Website used for "Open on website" links (defaults to the Vercel URL) |

## Checks

```bash
npm run typecheck --workspace=apps/mobile
cd apps/mobile && npx expo install --check
```

Expo regenerates typed route definitions while Metro is running; a newly added
screen typechecks after Metro has seen it.

## Layout

- `src/app` — screens (file-based routes). `(app)/(tabs)` are the bottom tabs.
- `src/components` — shared UI (`ui/` holds buttons, fields, headers).
- `src/context` — session and selected city.
- `src/lib` — API calls, one file per area (auth, leads, payments, uploads…).
