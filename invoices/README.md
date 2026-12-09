# Oxford Invoice Approvals

Invoice approval tool for Oxford Electrical Group. It reads supplier invoice PDFs, files them by job and supplier, flags price changes, and lets admin and project managers approve or reject them.

This repository holds **only the program**. Invoices, PDFs, prices and supplier details live in the company's private Supabase database, behind staff logins. Nothing private is stored here.

## Set up (once)

1. **Supabase project.** Sign up at supabase.com, then create a new project (any name, a strong database password, region Sydney).
2. **Database.** In the project, open **SQL Editor → New query**, paste everything from `supabase/setup.sql`, then press **Run**.
3. **Logins.**
   - Open **Authentication → Sign In / Providers**, then turn **off** "Allow new users to sign up".
   - Open **Authentication → Users → Add user** and add each staff member with their @oxfordgroup.com.au email and a starting password.
   - Under **Authentication → URL Configuration**, set the Site URL to the GitHub Pages address so password-reset links work.
4. **Connect the program.** Open **Project Settings → API**, copy the Project URL and the `anon` `public` key into `config.js`, then commit.
5. **Website.** In GitHub, open **Settings → Pages**, set Source to "Deploy from a branch", then choose `main` / `(root)`. The site appears at `https://stephennicolas.github.io/Invoice-approval/`.
6. **Price history.** Sign in, go to **Home → Price history → Load the data pack**, and pick the `Oxford data pack.json` file (kept privately, not in this repo). This only needs doing once for the whole team.

## Everyday use

Everyone opens the same web address and signs in. Changes show on every computer straight away. Use **Install app** in the header to keep it in the taskbar.

Only accounts ending in `@oxfordgroup.com.au` can see or change data, even if the address is shared.
