# Lab Toolbox app

The staff side of the Academy's tool checkout: tools, photos, who has what, alerts, nightly check, emails and settings. Brief: [issue #37](https://github.com/GetHealthyHome/lab/issues/37).

- **Sign-in:** the shared Healthy Home login, plus this app's own list (`lab_members`). Company admins who aren't on the list get nothing.
- **Database:** `../supabase/migrations` (prefix `lab_`) in the shared project. Follow the rules in GetHealthyHome/homesci-db.
- **Kiosk:** talks only to the `lab-kiosk` function with its own key (Settings > Kiosk).
- **Every five minutes** `lab-jobs` copies new tool pictures into private storage and sends emails that are due. Emails are off until an admin switches them on in Settings.

```
npm install
npm run dev          # needs .env.local, see .env.example
npm test && npm run typecheck
../scripts/test-sql.sh   # needs a local Postgres
```

## Going live, in order
1. Merge the homesci-db entry (prefix `lab_`, use of `profiles`).
2. Merge this, then run the migration in the Supabase SQL Editor and check it with read-only queries.
3. Add the first admin to `lab_members` (after that, admins add people in Settings).
4. Deploy `lab-kiosk` and `lab-jobs` with JWT checking off (they check their own key). `LAB_APP_URL` is only needed if the web address changes. `RESEND_API_KEY` is already there for the other apps.
5. Create the Vercel project with root directory `app` and the two `VITE_` values.
