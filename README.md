# Replyloom local preview

Run `node server.mjs` with Node.js 22 or newer and open http://127.0.0.1:3000/.

Create a shop account, save business details, and upload a CSV with these columns:

```csv
name,price,description,image_url,payment_url
```

Use a public HTTPS product photo URL and the checkout URL issued by your payment provider. Test by asking for the exact product name, such as “Show me the Linen Shirt.” A valid upload replaces the account’s catalog. Invalid rows leave the prior catalog intact.

## Supabase setup

1. Create a dedicated Supabase project. Run the SQL in `supabase/migrations/202612070001_replyloom.sql` in its SQL Editor.
2. Copy `.env.example` to `.env` and fill in the project URL, publishable key, and server-only secret key. Keep `.env` private. For WhatsApp token storage across deployments, set a stable 64-character hexadecimal `REPLYLOOM_WHATSAPP_KEY`.
3. In Supabase Authentication, enable the Email provider and turn off **Confirm email**. Replyloom uses this setting for instant sign-up. Configure the Auth Site URL for other Auth flows.
4. Start with `node --env-file=.env server.mjs`. Shop owners enter a business name, business phone number, email, and password. A successful signup opens the workspace immediately. The phone number is stored in the business profile.
5. To grant an admin access, have them sign up, verify their identity separately, and copy their User UID from Supabase Authentication. Then run the following in the Supabase SQL Editor after replacing the sample UUID. The dashboard appears in their workspace.

```sql
insert into public.replyloom_admins (account)
values ('00000000-0000-0000-0000-000000000000')
on conflict do nothing;
```

The dashboard counts registered accounts eligible for sign-in, workspaces used within the last seven days, and saved WhatsApp connections. Workspace data is accessed only through the app server. Supabase mode starts with a separate data store, and existing SQLite preview accounts remain local. Running without Supabase variables uses the local SQLite preview.

## WhatsApp Embedded Signup

Customers open **Connect with Meta**, choose or add their business number, and authorize Replyloom in Meta. Replyloom exchanges Meta’s short-lived code for a business token on the server, verifies the selected number, subscribes to its message events, and stores the token encrypted. Existing connections remain usable. Disconnect stops automated replies for the workspace; access can also be removed in Meta.

Before enabling the button on the HTTPS deployment:

1. Set up your Meta app for WhatsApp Embedded Signup as a Tech Provider. Create a Facebook Login for Business configuration and request the relevant WhatsApp permissions and Advanced Access for customer accounts.
2. Add the HTTPS app origin under the Meta login configuration’s allowed domains and redirect settings. Configure the app webhook at `https://your-domain/webhooks/whatsapp` and subscribe to message and account updates.
3. Set `WHATSAPP_APP_ID`, `WHATSAPP_SIGNUP_CONFIG_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, and a stable 64-character hexadecimal `REPLYLOOM_WHATSAPP_KEY` on the deployment. Use the secret and configuration from the same Meta app.
4. Open the HTTPS site with a Meta app-role account first. Complete setup and send a message to the business number from a different number to verify live replies.

The connection currently covers Cloud API numbers. Onboarding a number shared with the WhatsApp Business mobile app requires Meta Coexistence and its additional synchronization workflow. Configure the Meta flow for Cloud API onboarding.

For local credential storage, the server can create `replyloom-whatsapp.key`. Keep that file private and preserve it with the local database. Existing server-managed `WHATSAPP_CONNECTIONS` mappings remain supported.

Meta reference: https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/implementation

## Vercel

Deploy this repository with the checked-in Vercel configuration. Add the three Supabase variables from .env.example in the Vercel project’s Environment Variables, apply the Supabase migration, and redeploy. Set the Supabase Auth Site URL to the deployed origin. Add REPLYLOOM_WHATSAPP_KEY as a stable server-only value before connecting a WhatsApp number on Vercel.
