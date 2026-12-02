# Microsoft 365 setup (read-only)

Done once by Wheel King's Microsoft 365 administrator (Gurudit Singh). The platform reads two mailboxes and nothing else:

- `wheelking_email_scope@wheelkingtranshaul.com`
- `reports@wheelkingtranshaul.com`

It only reads. It never sends, replies, moves, flags or deletes mail, so it needs no permission to do so.

## 1. Register the app

Microsoft Entra admin center → **App registrations → New registration**

- Name: `Ravity Mail Intelligence (read-only)`
- Supported account types: **this organisational directory only**
- No redirect URI

Note the **Directory (tenant) ID** and **Application (client) ID**.

## 2. Permission: Mail.Read (application)

**API permissions → Add a permission → Microsoft Graph → Application permissions → Mail.Read** → **Grant admin consent for Wheel King**.

Do not add Mail.ReadWrite or Mail.Send.

## 3. Client secret

**Certificates & secrets → New client secret** (24 months). Copy the **value** once; it is entered in the app, not sent by email.

## 4. Limit the app to the two mailboxes (Exchange Online)

Without this step, Mail.Read would allow reading every mailbox in the tenant. In Exchange Online PowerShell:

```powershell
Connect-ExchangeOnline
New-DistributionGroup -Name "Ravity Mail Intelligence scope" -Alias ravity-scope -Type Security `
  -Members wheelking_email_scope@wheelkingtranshaul.com, reports@wheelkingtranshaul.com
New-ApplicationAccessPolicy -AppId <Application (client) ID> -PolicyScopeGroupId ravity-scope@wheelkingtranshaul.com `
  -AccessRight RestrictAccess -Description "Ravity read-only: two mailboxes"
# Check: the first must say Granted, the second Denied
Test-ApplicationAccessPolicy -AppId <client ID> -Identity reports@wheelkingtranshaul.com
Test-ApplicationAccessPolicy -AppId <client ID> -Identity someone.else@wheelkingtranshaul.com
```

(Exchange RBAC for Applications, with a management scope, can be used instead of an application access policy.)

## 5. Enter it in the app

**Settings → Mailboxes → Microsoft 365 connection**: tenant ID, client ID, client secret → Save (or put them in `.env` as `MS_TENANT_ID`, `MS_CLIENT_ID`, `MS_CLIENT_SECRET`; `npm run check-m365` tests them from the command line). Then **Test** on each mailbox: it shows how many items it can see in Inbox and Sent Items. The first read takes in the number of days set under **Days of email to analyse** (90 by default); after that only new mail is read, every 5 minutes.

## Network (SOW Schedule 2)

Outbound HTTPS from the server to `login.microsoftonline.com`, `graph.microsoft.com`, `api.anthropic.com` (Claude, the main AI) and `generativelanguage.googleapis.com` (Gemini, the backup).
