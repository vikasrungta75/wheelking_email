# Microsoft 365 setup (for Wheel King's Microsoft 365 administrator)

The app reads the configured mailboxes and nothing else. It cannot send, delete, move or change any email.
It uses one Entra ID app registration with the **application** permission `Mail.Read`, limited to the mailboxes in
scope by an Exchange **ApplicationAccessPolicy**. Single sign-on (optional) uses the same or a second registration with
delegated `openid profile email` only.

Takes about 15 minutes. You need the Global Administrator (or Application Administrator plus Exchange Administrator) role.

## 1. Mail-enabled security group for the mailboxes in scope

Exchange admin centre → Recipients → Groups → Add a group → **Mail-enabled security**.

- Name: `WK Email Intelligence - mailboxes in scope`
- Email: for example `wk-ei-scope@wheelkingtranshaul.com`
- Members: every mailbox the app should read (for example `wheelking_email_scope@wheelkingtranshaul.com`). Add new
  mailboxes here later; the app can only read members of this group.

## 2. App registration

Entra admin centre → Identity → Applications → App registrations → **New registration**.

- Name: `Ravity Email Issue Intelligence`
- Supported account types: **this organisational directory only**
- Redirect URI: leave empty for now (step 6 adds it for sign-in)

Note the **Application (client) ID** and **Directory (tenant) ID** from the Overview page.

## 3. Permission: Mail.Read (application), nothing else

App → API permissions → Add a permission → Microsoft Graph → **Application permissions** → `Mail.Read` → Add.
Then **Grant admin consent for Wheel King TransHaul**.

Remove `User.Read` (delegated) if you do not use sign-in with this registration. Do **not** add `Mail.ReadWrite`,
`Mail.Send` or any other permission: the app needs none of them, and it only ever calls these read-only endpoints:

```
GET /users/{mailbox}/mailFolders/{folder}/messages        (list, filtered by receivedDateTime)
GET /users/{mailbox}/messages?$filter=conversationId eq … (earlier emails in a thread, for context)
```

## 4. Restrict the app to the mailboxes in scope (ApplicationAccessPolicy)

Without this step an application `Mail.Read` grant could read every mailbox in the tenant. In PowerShell:

```powershell
Install-Module ExchangeOnlineManagement   # once
Connect-ExchangeOnline -UserPrincipalName admin@wheelkingtranshaul.com

New-ApplicationAccessPolicy -AppId <Application (client) ID> `
  -PolicyScopeGroupId wk-ei-scope@wheelkingtranshaul.com `
  -AccessRight RestrictAccess `
  -Description "Ravity Email Issue Intelligence: read only the mailboxes in scope"

# Check: should say Granted for a member and Denied for anyone else
Test-ApplicationAccessPolicy -AppId <Application (client) ID> -Identity wheelking_email_scope@wheelkingtranshaul.com
Test-ApplicationAccessPolicy -AppId <Application (client) ID> -Identity someone.else@wheelkingtranshaul.com
```

The policy can take up to an hour to apply. (Microsoft is moving these policies to *RBAC for Applications*; if your
tenant uses that, assign the `Application Mail.Read` role scoped to a management scope that contains the same group.)

## 5. Client secret

App → Certificates & secrets → New client secret. Choose 12 or 24 months and put a reminder in the calendar before it
expires. Copy the **Value** (shown once).

Give these three values to Ravity through a secure channel (not plain email):

| Value | Where it goes |
|---|---|
| Directory (tenant) ID | Admin → Settings → Microsoft 365, or `MS_TENANT_ID` |
| Application (client) ID | Admin → Settings → Microsoft 365, or `MS_CLIENT_ID` |
| Client secret value | Admin → Settings → Microsoft 365 (stored encrypted), or `MS_CLIENT_SECRET` |

Then Admin → Operations → **Test connection** for each mailbox.

## 6. Optional: sign in with Microsoft (Entra SSO)

App → Authentication → Add a platform → **Web** → Redirect URI:

```
https://<the app's address>/api/auth/sso/callback
```

API permissions: Microsoft Graph → **Delegated** → `openid`, `profile`, `email`. Admin consent.
In the app: Admin → Settings → Single sign-on → turn on, enter the tenant ID, client ID and a client secret
(this registration's or a separate one). Only people already added under Admin → Users can sign in; their role and
departments come from the app, and MFA comes from your Conditional Access policies.

## Removing access

Delete the client secret or the app registration. The app stops reading at once and shows the error under
Admin → Operations; nothing in the mailboxes is affected.
