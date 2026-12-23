# RivoCity Central FCM Push — Setup and Rollout

## Current implementation scope

The feature branch contains:
- A Supabase migration for authenticated FCM device tokens and a private delivery queue.
- A queue-processing Edge Function using Firebase Cloud Messaging HTTP v1 and FID targets.
- Native FID registration in Customer and Rider.
- FID-based Web Push registration and service-worker handlers in Vendor Portal, Admin Panel, and Lane (Firebase JS SDK 12.14.0+).
- A database trigger that creates Picker notifications when an order is assigned, reassigned, unassigned, or cancelled while assigned. These notification rows enter the same central push queue.

The migration has been syntax-checked inside a transaction and rolled back. It has **not** been applied to production. The Edge Function has **not** been deployed. No branch has been merged to main.

## Firebase project

- Firebase project: `rivocity-cf9d5`
- Customer Android package: `com.rivo.city.customer`
- Rider Android package: `com.rivo.ved.rivorider`

### Android config files

Download the Android config files from Firebase Project Settings → Your apps and place them at:

- `D:\RIVOCITY\rivocustomer\google-services.json`
- `D:\RIVOCITY\rivorider\google-services.json`

Do not commit service-account private keys. The Android `google-services.json` files are client configuration files and can be committed if desired, but keep each file in its matching app only.

### Register three Firebase Web Apps

In Firebase Console → Project settings → Your apps, register:
1. RivoCity Vendor Portal
2. RivoCity Admin Panel
3. RivoCity Lane

Use the production origins of the three web apps. Enable Cloud Messaging for the project and generate a Web Push certificate key pair (VAPID public key) under Cloud Messaging → Web configuration.

For each web app, copy its Firebase Web App config into that repository's `public/firebase-config.js`:
- `vendorportal/public/firebase-config.js`
- `rivo-admin/public/firebase-config.js`
- `rivocity-lane/public/firebase-config.js`

Replace the `REPLACE_WITH_...` values. The Firebase web config and VAPID public key are public client configuration; **never place the Firebase service-account private key in this file**. The client uses `register()` and `onRegistered()` to store the FID, not the deprecated `getToken()` API. The modular client SDK is loaded from Firebase's 12.14.0 CDN modules; the existing PWA `/sw.js` service worker is supplied to the registration call.

Web Push requires HTTPS (localhost is suitable for local development). Browser support and permission requirements vary; test Android Chrome first. The user must explicitly click **Enable push notifications** in each web app.

## Install native dependencies

Both native apps use React Native Firebase 27.0.0 and Expo SDK 57 / React Native 0.86. FID registration is enabled in the Expo Messaging config plugin; this uses the current Firebase Installation ID APIs instead of deprecated FCM registration-token APIs. The native library requires a custom development/production build; Expo Go is not supported.

Use Node.js 24.12.0 or newer for dependency installation (the RN Firebase 27 dependency tree includes Firebase 13 packages with a Node 24.12 engine requirement). Expo SDK 57 itself supports Node 22.13+, but the FCM dependency tree is stricter.

After pulling the feature branch, run in each app directory:

```powershell
npm install
```

This regenerates the npm lockfile correctly for the added native dependencies. Commit the resulting `package-lock.json` to the same feature branch before CI/EAS builds.

Then run:

```powershell
npx expo prebuild
npx expo run:android
```

Do not use `expo prebuild --clean` unless you intentionally want to regenerate all native project files. Test on a physical Android device with notifications allowed.

## Supabase deployment — only after review

Project ref: `fduolwqvevmkgmicyviy`

1. Review and apply `supabase/migrations/20261222070000_central_fcm_push_notifications.sql`.
2. Deploy the Edge Function:

```powershell
supabase functions deploy process-push-notification-queue --project-ref fduolwqvevmkgmicyviy
```

3. Add these Edge Function secrets in Supabase Dashboard → Edge Functions → Secrets:
   - `FIREBASE_SERVICE_ACCOUNT_JSON`: the complete Firebase service-account JSON for project `rivocity-cf9d5`.
   - `PUSH_DISPATCH_SECRET`: a long, randomly generated secret used only by the queue dispatcher.

The service account must have permission to send Firebase Cloud Messaging messages. Never commit its JSON key or paste it into source code.

## Queue scheduler

The Edge Function processes queued notifications in batches. New clients register Firebase Installation IDs (FIDs), and the queue worker targets them with the FCM HTTP v1 `fid` field. The schema retains an `identifier_type` discriminator so legacy registration tokens can be supported during migration. It must be called periodically; otherwise notifications remain queued.

Enable the Supabase `pg_cron`, `pg_net`, and `vault` extensions. Store the Supabase service-role key and the dispatch secret in Vault (not in a migration or source file):

```sql
select vault.create_secret('<SUPABASE_SERVICE_ROLE_KEY>', 'RIVO_SUPABASE_SERVICE_ROLE_KEY', 'FCM queue scheduler auth');
select vault.create_secret('<PUSH_DISPATCH_SECRET>', 'RIVO_PUSH_DISPATCH_SECRET', 'FCM queue dispatcher secret');
```

Then schedule the dispatcher once per minute:

```sql
select cron.schedule(
  'process-rivocity-push-queue',
  '* * * * *',
  $job$
  select net.http_post(
    url := 'https://fduolwqvevmkgmicyviy.supabase.co/functions/v1/process-push-notification-queue',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (
        select decrypted_secret from vault.decrypted_secrets
        where name = 'RIVO_SUPABASE_SERVICE_ROLE_KEY'
      ),
      'apikey', (
        select decrypted_secret from vault.decrypted_secrets
        where name = 'RIVO_SUPABASE_SERVICE_ROLE_KEY'
      ),
      'x-push-dispatch-secret', (
        select decrypted_secret from vault.decrypted_secrets
        where name = 'RIVO_PUSH_DISPATCH_SECRET'
      )
    ),
    body := '{}'::jsonb
  );
  $job$
);
```

Do not schedule this before the Edge Function secrets and migration are in place. Confirm the job exists with `select * from cron.job;` and inspect execution results in `cron.job_run_details`.

## Validation checklist

- [ ] Both Android `google-services.json` files are in the correct local app roots.
- [ ] Three Firebase Web Apps have been registered and each `firebase-config.js` has real values.
- [ ] VAPID key is correct and each web app is served over HTTPS.
- [ ] Native `npm install` lockfiles have been regenerated and committed.
- [ ] Migration applied after review.
- [ ] Edge Function deployed and secrets configured.
- [ ] Cron dispatcher enabled.
- [ ] Customer, Rider, Vendor, Admin, and Lane token rows appear with the correct `app_id` and `platform`.
- [ ] Test notifications are delivered and notification click-through routes to the expected screen.
- [ ] Logout removes the device token for web apps; native logout cleanup still needs to be completed in every sign-out flow.
- [ ] Retry handling, invalid-token cleanup, and multi-device delivery are tested.

## Known remaining work

- Native logout cleanup needs to be added to all Customer/Rider sign-out entry points.
- Foreground notification presentation on native apps needs a device test and final UX decision.
- Notification event producers still need to be routed consistently through the existing `public.notifications` table.
- End-to-end testing and production rollout have not been completed.
