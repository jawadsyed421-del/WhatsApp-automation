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

## WhatsApp Cloud API

In the workspace, use **Connect WhatsApp** to enter your Meta Cloud API Phone Number ID and access token. The token needs access to that phone number and messaging permission to send replies. Replyloom checks the number against Meta, encrypts the token, and displays only the verified number and name.

The local preview stores its encryption key in `replyloom-whatsapp.key`. Keep that file private and preserve it with the local database. Deployments can supply a stable 64-character hexadecimal key through `REPLYLOOM_WHATSAPP_KEY`.

For live replies, the platform operator must set `WHATSAPP_APP_SECRET` and `WHATSAPP_VERIFY_TOKEN` for the receiving Meta app. Expose only `/webhooks/whatsapp` to Meta over public HTTPS and subscribe the receiving app to the connected WhatsApp Business Account’s message events. A successful number lookup does not verify webhook delivery or sending permissions. `WHATSAPP_GRAPH_VERSION` overrides the default Graph API version.

Existing server-managed `WHATSAPP_CONNECTIONS` mappings remain supported. Remove a server-managed mapping in the deployment configuration to stop that route.

The webhook uses the same catalog reply logic as the test chat. Incoming text messages that name a catalog item can receive its photo and a caption with the payment link. The catalog links to an existing checkout. Delivery results are recorded in the configured database. Ambiguous provider timeouts are recorded without automatically resending.

Meta reference: https://www.postman.com/meta/whatsapp-business-platform/request/li0unxe/get-phone-number-by-id

## Vercel

Deploy this repository with the checked-in Vercel configuration. Add the three Supabase variables from .env.example in the Vercel project’s Environment Variables, apply the Supabase migration, and redeploy. Set the Supabase Auth Site URL to the deployed origin. Add REPLYLOOM_WHATSAPP_KEY as a stable server-only value before connecting a WhatsApp number on Vercel.
