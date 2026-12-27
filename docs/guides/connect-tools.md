# Connect the tools

From an empty instance to the first measurement, for a person who is not a programmer. The app must already run and you must
have an admin account: see [Getting started](getting-started.md).

This guide is a draft. The screens of Echolot are described as they are; the steps in the panels of other companies come from
their documentation and have not been walked through on a clean instance yet. A panel may name a button differently.

## Tutorials in the app

Each connection has a tutorial: one short step on screen, the link to the right panel and the values to copy. Open it with "How
to do it" where the connection is missing, or from "Tutorials" in the menu of a site. "Someone else will do it" copies all of
it as a message.

| Tutorial | What you need for it |
|---|---|
| Search Console | To be an owner of the property |
| Google Analytics | The role Administrator |
| Bing | The website verified in Bing Webmaster Tools; in Echolot an admin, or the owner's link |
| Logs of a server | Access to the server or to the code of the website; an admin of Echolot for the token |
| Logs of WordPress | The hosting panel (cPanel, Plesk or another) |
| Cloudflare, only for websites behind it | A role that may change the settings of the domain |
| IndexNow | To put a file in the main folder of the website |
| Google listing, for firms that serve a place | The account that manages the listing |
| OpenRouter, DataForSEO, Google OAuth client (admins) | An account with each of them |

## What you need

| Tool | What it gives | Without it |
|---|---|---|
| DataForSEO | Search results, maps and answers of assistants | Nothing is measured |
| OpenRouter | The language model that reads pages and answers | The firm is not recognised and answers are not read |
| Google | Search Console and Analytics of your websites | You do not see what people search for or how many come from assistants |
| Server logs, for each website | Which bots of assistants and search engines fetched which page | The screens say that nobody knows |
| Bing, for each website | What people search for in Bing and whether it knows your pages | Nothing else stops; the screens say that Bing is not connected |

DataForSEO and OpenRouter are paid from your own account with them. Each tool can be skipped and connected later in App settings,
Tools. Echolot checks every key before it saves it encrypted, and asks for your Echolot password.

## 1. DataForSEO

1. Create an account and open [API Access](https://app.dataforseo.com/api-access).
2. Copy the API login and the API password. This is not the password you sign in to their website with.
3. In Echolot open "Connect the tools" or App settings, Tools. Paste both and press "Check and save". You see the balance.

You can set a daily limit of spending in your account at DataForSEO.

## 2. OpenRouter

1. Create an account, add credit and open [API Keys](https://openrouter.ai/settings/keys).
2. Create a key with a spending limit and copy it. It is shown once.
3. In Echolot paste it and press "Check and save".
4. Under "Check of the reading model" keep the proposed model or choose another and press "Check the model". It reads 33
   invented answers, about 40 paid requests, and the page shows how often it agrees with a person.
5. When it may read answers, press "Change" at OpenRouter, choose it for reading and press "Check and save". A model for
   writing needs no check.

## 3. Google

Echolot reads and never changes anything in Google. The usual way is one technical address, called a service account. The owner
of a website gives it access as they would to a person, and Google does not have to verify your app.

Do this a few days before you need it: Google may say for some hours, or a day or two, that a new address does not exist.

1. Open [Google Cloud](https://console.cloud.google.com/) and create a project.
2. Turn on three APIs in it: [Search Console](https://console.cloud.google.com/apis/library/searchconsole.googleapis.com),
   [Analytics Admin](https://console.cloud.google.com/apis/library/analyticsadmin.googleapis.com) and
   [Analytics Data](https://console.cloud.google.com/apis/library/analyticsdata.googleapis.com).
3. [Create a service account](https://docs.cloud.google.com/iam/docs/service-accounts-create). It needs no role in the project.
4. Open the account, then Keys, Add key, Create new key, JSON. A file is saved on your computer.
   If Google refuses, your organisation blocks such keys with the rule `iam.disableServiceAccountKeyCreation` or
   `iam.managed.disableServiceAccountKeyCreation`. Its administrator can
   [exempt this one project](https://docs.cloud.google.com/iam/docs/keys-create-delete).
5. In Echolot, App settings, Tools, Google, paste the whole contents of the file and press "Check and save". From then on only the
   address of the account is shown. Delete the file from your computer.

### Another method: the button "Connect with Google"

You need it only if people should sign in with Google instead of adding an address. Create an OAuth client of the type "Web
application" in the same project, add the redirect address that App settings, Tools shows, and paste the client ID and secret. Who
may sign in depends on the [user type](https://support.google.com/cloud/answer/15549945) of the app in Google Cloud. Do not leave
it in "Testing": the access then ends after 7 days.

While the app is in "Testing", add each account that will connect under Audience, Test users.

## 4. Connect the data of a website

Add the website first (step 5 of [Getting started](getting-started.md)). Then "Next: connect data" opens its two sources.

**You have access to its Google accounts.** Copy the address and add it:

- in Google Analytics: Admin, Property access management, with the role Viewer;
- in Search Console: Settings, Users and permissions, with the permission Restricted.

Echolot finds the property by itself. Check that it is the right one and press "Connect".

**Somebody else has them.** Press "Make a link" under "Link for the owner of the website" and send the link to that person.

- It opens one page with the same steps. If an admin made the link, it also has a field for the key from Bing. They need no account in Echolot and see nothing else of it, only the address of the
  website and the address to add.
- It works for 7 days and once: until Search Console, Analytics and Bing are all connected, or until they press "Finish" after
  at least one.
- It is shown to you once. A new link ends the one before, and "Withdraw the link" ends it at once. It also ends when the
  member who made it changes their password or loses access.
- Send it only to the person it is for: whoever has it can connect the data of that website.

You do not have to wait: skip the step and go on. What the owner connects later is read from then on, 16 months back in Search
Console.

### Bing, optional

Some assistants search through Bing. The key belongs to one website, so it is on the page "Connections" of
the site, not in App settings, Tools. Each source there is one line that opens. Only an admin can paste it, or the owner of the website through their link.

1. Is the website in [Bing Webmaster Tools](https://www.bing.com/webmasters/)? If not, importing it there from Google Search
   Console takes a minute.
2. There open Settings, API access, and copy the API key. It opens every website of that account, but Echolot reads only yours.
3. In Echolot paste it under "Bing Webmaster Tools" and press "Check and connect". The key is checked first, then stored
   encrypted and never shown again.

When Bing has the website only under another address, for example without "www.", you choose it yourself. Bing counts each
address apart, so it is better to add there the address at which the website answers. "Disconnect" deletes the key and keeps
what was read.

**The titles in Bing.** The API of Bing gives no titles, so the first stage of the report has all its points only after somebody
compares them:

1. In Bing Webmaster Tools open URL Inspection and paste the address of an offer or pricing page.
2. Copy the title that Bing shows.
3. In Echolot open the page "Traffic and bots" of the site and its part "Bing and Copilot". Open the address there, paste the
   title and press "Compare with the page".

Do it before a measurement. A title counts for 90 days, or until the title of the page changes.

### Citations in Copilot, optional

This needs no key, only somebody who can open the website in Bing Webmaster Tools, set to English.

1. There open AI Performance, choose the period and export the tables: days, grounding queries, pages.
2. In Echolot open the page "Traffic and bots" of the site, its part "Bing and Copilot", and find "Copilot citations". Choose a file or drop it on the field, tick that it is
   of this website and press "Import".
3. The files of queries and pages do not say which days they are of. Give the period you chose in Bing and press "Import" again.

Repeat it every two weeks. Days that came before are replaced, not counted twice.

### Telling Bing and IndexNow about changes, optional

On the page "Connections", under "Tell search engines about changes". Both are off until you switch them on. "Accepted" means that the
message was taken, not that the page is in the index.

**Bing.** With Bing connected, an admin presses "Switch on for Bing". Changed offer and pricing pages are then sent within the
quota that Bing sets. The key of the connected account is used for that. It works only when Bing has the website under the address
at which it answers, with or without "www." alike.

**IndexNow.** It needs no account, only a file on the website:

1. Is something else sending changes already? Rank Math, Yoast Premium, the IndexNow plugin, a deploy script and Cloudflare
   (Crawler Hints) can. Use one of them or Echolot, not both.
2. Press "Make the key". You see the name of the file, its content and the address at which it has to open.
3. Put the file in the main folder of the website: `public/` in Next.js, the folder with `wp-config.php` in WordPress. The key is
   no secret.
4. Tick the box and press "Check the file and switch on". Leave the file where it is, because it is checked before every sending.
5. To report the whole website once, press "Submit all pages of the sitemap". It can be done once in 24 hours.

### The logs of the server, optional

They show which bots really fetch the website. You give files, or an app in Next.js or Node.js reports the bots by
itself. See [Add the logs of the website's server](server-logs.md).

## 5. Settings to look at by hand

The page "Connections" ends with what no tool shows: whether Search Console lets the website into AI answers, what Cloudflare does
with bots, the channel and the key events in Google Analytics, Bing Places, Apple Business Connect and Wikidata. Look at each one
in its panel and press "Confirm". The date and your name are kept. The report lists the rest as not checked.

## 6. The first measurement

1. Open the questions of the site, press "Collect questions", correct them and press "Only approve". The other button, "Approve and start audit zero", starts the paid measurement at once.
2. To try the setup without a final result, run a trial:

   ```
   docker compose exec web node cli.mjs measure --site <address> --kind trial
   ```

3. Press "Start audit zero". It is measured once for a site and may take a few hours; you can close the page.

## When something does not work

| What you see | What to do |
|---|---|
| Google does not find the address | Try again tomorrow. It is a known error of Google with new addresses |
| "This is a Measurement ID" | You pasted the number that starts with G-. The property number has digits only: Admin, Property details |
| A source "Needs attention" | The access was taken away. Give it again and press "Check again" |
| "This website is not in the Bing account of this key" | The key is from another account, or the website is not in Bing yet. Add it there, then try again |
| "The website is in Bing but not verified yet" | Verify it in Bing Webmaster Tools and try again |
| IndexNow: "the file does not open under this address" | Open the address yourself. It must show the key alone, without signing in or a redirect |
| Bing "Needs attention" | The key was changed or removed in Bing. Copy the new one and paste it |
| "Echolot has no good reading of this page" at a title from Bing | Reload and try again in a few minutes. If it repeats, check that the page opens |
| "Echolot does not know these columns" | Set Bing Webmaster Tools to English and export again. If it repeats, report the names from the message |
| Work with a tool is stopped | App settings, Tools says why. Remove the reason and press "Resume" |
