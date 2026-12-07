# Replyloom local preview

Run `node server.mjs` with Node.js 22 or newer and open http://127.0.0.1:3000/.

Create a shop account, save business details, and upload a CSV with these columns:

```csv
name,price,description,image_url,payment_url
```

Use a public HTTPS product photo URL and the checkout URL issued by your payment provider. Test by asking for the exact product name, such as “Show me the Linen Shirt.” A valid upload replaces the account’s catalog. Invalid rows leave the prior catalog intact.

## WhatsApp Cloud API

In the workspace, use **Connect WhatsApp** to enter your Meta Cloud API Phone Number ID and access token. The token needs access to that phone number and messaging permission to send replies. Replyloom checks the number against Meta, encrypts the token, and displays only the verified number and name.

The local preview stores its encryption key in `replyloom-whatsapp.key`. Keep that file private and preserve it with the local database. Deployments can supply a stable 64-character hexadecimal key through `REPLYLOOM_WHATSAPP_KEY`.

For live replies, the platform operator must set `WHATSAPP_APP_SECRET` and `WHATSAPP_VERIFY_TOKEN` for the receiving Meta app. Expose only `/webhooks/whatsapp` to Meta over public HTTPS and subscribe the receiving app to the connected WhatsApp Business Account’s message events. A successful number lookup does not verify webhook delivery or sending permissions. `WHATSAPP_GRAPH_VERSION` overrides the default Graph API version.

Existing server-managed `WHATSAPP_CONNECTIONS` mappings remain supported. Remove a server-managed mapping in the deployment configuration to stop that route.

The webhook uses the same catalog reply logic as the test chat. Incoming text messages that name a catalog item can receive its photo and a caption with the payment link. The catalog links to an existing checkout. Delivery results are recorded in SQLite. Ambiguous provider timeouts are recorded without automatically resending.

Meta reference: https://www.postman.com/meta/whatsapp-business-platform/request/li0unxe/get-phone-number-by-id
