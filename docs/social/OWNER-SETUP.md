# Padre65 Social: what Daniel needs to set up

You can do these while the build continues. Each step is one action. Anything
marked **(Claude)** is mine to do once you've finished the steps before it.

Never paste a key or password into chat. Put them in the file named in step C1,
which stays on this PC and is never committed or uploaded.

---

## A. Cloudflare R2 (photo storage)

1. Go to **dash.cloudflare.com** and sign in, or sign up with a company email
   such as info@padre65.com.
2. In the left menu, click **R2 Object Storage**.
3. If asked, click **Add R2 subscription** and add a card. The free allowance is
   10 GB, and nothing is charged below it.
4. Click **Create bucket**. Name it `padre65-social-test` and leave everything
   else as it is. Click **Create bucket**.
5. Repeat step 4 with the name `padre65-social-production`.
6. Don't turn on **Public access** on either bucket.
7. Back on the R2 page, click **Manage API tokens**, then **Create API token**.
8. Set **Permissions** to **Object Read & Write**, choose **Apply to specific
   buckets only**, and pick `padre65-social-test`. Click **Create API Token**.
9. Copy the **Access Key ID**, the **Secret Access Key** and the **Account ID**
   into the file from step C1. The secret is shown only once.
10. Repeat steps 7–9 for `padre65-social-production`. Copy those values into the
    production section of the same file.
11. Open each bucket, go to **Settings**, find **CORS policy**, click
    **Add CORS policy**, and paste this:

    ```json
    [
      {
        "AllowedOrigins": ["https://club.padre65.com", "https://events.padre65.com", "http://localhost:3000"],
        "AllowedMethods": ["GET", "PUT", "HEAD"],
        "AllowedHeaders": ["content-type"],
        "ExposeHeaders": ["ETag"],
        "MaxAgeSeconds": 3600
      }
    ]
    ```

    I'll add the staging address to the test bucket once it exists.

## B. Supabase (the database for guests, likes and comments, not the photos)

1. Go to **supabase.com/dashboard** and sign in or sign up with the company email.
2. Click **New project**. Name it `padre65-social-test`, set the region to
   **West EU (London)**, and click **Generate a password**. Copy the password
   into the file from step C1, then click **Create new project**.
3. When the project is ready, click **Connect** at the top.
4. Under **Transaction pooler**, copy the connection string into the file as
   `SOCIAL_DATABASE_URL`. Replace `[YOUR-PASSWORD]` in it with the password.
5. Under **Session pooler**, copy that string as `SOCIAL_MIGRATE_URL`, again
   with the password filled in.
6. Don't create any tables. I'll apply the schema.
7. Production can wait until the test version has been reviewed. When it's
   time, repeat steps 2–5 with the name `padre65-social-production`.

## C. Hand-over

1. Open `C:\Claude Apps\Padre65\social-keys.env` (already
   created, with empty fields) and fill in what you copied. Save it.
2. Tell me "Social keys are in". **(Claude)** I'll then:
   - generate the two secrets,
   - push everything to Vercel as server-only variables,
   - apply the database schema,
   - check that R2 and Supabase respond,
   - put up a preview deploy for staging.
3. Send me the **names and email addresses of the two admins**. **(Claude)**
   I'll create the accounts. Each admin then sets a password and scans a QR
   code into an authenticator app (Google Authenticator, 1Password or similar)
   on first sign-in.

## D. Test photos

1. Make a folder, `C:\Claude Apps\Padre65\social-test-photos`.
2. Put 20–40 photos in it that the people pictured are happy to have used.
   Include:
   - some portrait and some landscape shots,
   - one very large JPEG,
   - a few iPhone photos still in HEIC.

   Copies only. Keep the originals in Drive.
3. Tell me when the folder is ready. **(Claude)** I'll import them through the
   real pipeline. Uploading files straight to R2 doesn't put them in the gallery.

## E. One decision

**Vercel plan.** The `padre` team on Vercel is on the free **Hobby** plan, which
Vercel restricts to non-commercial use. Social is commercial, and so, strictly,
is the events site already running there. Pro is a paid per-seat plan. Nothing
has been changed. Tell me whether to leave it or whether you'll upgrade.

---

## Trying the local version now

The local version needs no accounts. It uses fictional guests and the event
site's own photos.

1. **(Claude)** starts it, or run `npm run dev` in this folder.
2. Open **http://localhost:3000/social**.
3. The codes are in `C:\Claude Apps\Padre65\event-rsvp\.social-data\seed-credentials.txt`.
