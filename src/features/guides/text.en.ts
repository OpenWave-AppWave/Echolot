import type { GuideKey, GuideText } from "./types";

const COPY_ACCOUNT = { do: "Copy the address of the account you will let in." };
const NO_LOGS = "Without logs we do not know which bots visit the website.";

export const TEXT: Record<GuideKey, GuideText> = {
  search_console: {
    title: "Connect Search Console",
    gain: "You will see what people search for when Google shows your website.",
    missing: "Without Search Console we do not know how many people clicked.",
    blocked: ["Only an owner of the property sees “Users and permissions”.", "Another website is chosen in Search Console.", "Google cannot find the account address. Try again tomorrow."],
    steps: [
      COPY_ACCOUNT,
      { do: "Open the list of users of your website and add one.", see: "First check at the top that it is the right website." },
      { do: "Paste the address, choose this level of access and confirm." },
      { do: "When we find the property, choose it and press “Connect”." },
    ],
  },
  analytics: {
    title: "Connect Google Analytics",
    gain: "You will see how many people come from AI assistants and what they do.",
    missing: "Without Analytics we do not know how many visits AI assistants bring.",
    blocked: ["Only a person with the “Administrator” role can add users.", "Another account or property is open.", "Google cannot find the account address. Try again tomorrow."],
    steps: [
      COPY_ACCOUNT,
      { do: "Open Analytics and go to the access management of the property.", see: "“Admin” (Administracja), then “Property access management” (Zarządzanie dostępem do usługi)." },
      { do: "Press “+” and choose to add users." },
      { do: "Paste the address, choose this role and press “Add” (Dodaj)." },
      { do: "Choose the property and press “Connect”.", see: "Not on the list? Type its number from “Admin”, “Property details”." },
    ],
  },
  bing: {
    title: "Connect Bing",
    gain: "You will see what people search for in Bing and whether it knows your pages.",
    missing: "Without Bing we do not know whether it knows your pages.",
    blocked: ["The website is not on this account, or it is not verified.", "You are signed in with another Microsoft, Google or Facebook account.", "The account has a key already. It can have only one."],
    steps: [
      { do: "Open Bing Webmaster Tools and sign in.", see: "Your website is not there? Import it from Google Search Console (Import)." },
      { do: "Open the settings at the top right, then the API access.", see: "“Settings” and “API Access”." },
      { do: "Generate an API key and copy it.", see: "The button is “Generate API Key”. The first time, accept the terms." },
      { do: "Paste the key and press “Check and connect”." },
    ],
  },
  logs_server: {
    title: "Logs of a website on a server",
    gain: "You will see which bots really fetch your pages.",
    missing: NO_LOGS,
    blocked: ["You have no access to the server. Send this to your developer.", "Only an admin of Echolot makes the token.", "The server cannot run the script. Upload the log files by hand."],
    steps: [
      { do: "Get ready your access to the server (SSH) or to the code of the website.", see: "One of the two is enough." },
      { do: "Is the website behind Cloudflare or another proxy? Check that the log holds the real address of the visitor.", see: "Without a proxy, go on." },
      { do: "Choose where the website runs and press “Make a token”. Copy the token and the code, then run them on your side.", see: "The token is shown once." },
    ],
  },
  logs_wordpress: {
    title: "WordPress logs from the hosting",
    gain: "You will see which bots have already been on your website.",
    missing: NO_LOGS,
    blocked: ["The panel shows no logs. Ask the hosting for the “access log” in the combined format.", "The hosting deletes old logs. Switch on their archive in the panel."],
    steps: [
      { do: "Sign in to the hosting panel of this website." },
      { do: "Download the access log of your domain.", see: "cPanel: “Metrics”, “Raw Access”. Plesk: “Websites & Domains”, “Logs”, “Manage Log Files”, the download arrow." },
      { do: "Choose the downloaded files and press “Read the logs”.", see: "Leave .gz files packed, unpack a .zip first." },
    ],
  },
  cloudflare: {
    title: "Let AI bots through Cloudflare",
    gain: "AI assistants will be able to read your pages.",
    missing: "We do not know whether Cloudflare blocks AI bots.",
    blocked: ["Your role in Cloudflare cannot change settings.", "Cloudflare belongs to the hosting or an agency. Send them the message.", "An older panel calls this “Block AI bots”."],
    steps: [
      { do: "Open the security settings of your domain.", see: "Choose the account and the domain if the panel asks." },
      { do: "Filter by “Bot traffic” and open these policies." },
      { do: "Set this for “Search”, “Agent” and “Training”, then press “Save”.", see: "Then robots.txt decides about training of models." },
      { do: "When Cloudflare has saved it, press “Confirm”.", see: "Echolot cannot see that panel." },
    ],
  },
  indexnow: {
    title: "Switch on IndexNow",
    gain: "Bing will learn sooner about changed pages.",
    missing: "Without IndexNow Bing looks for changes on its own.",
    blocked: ["You cannot upload a file to the website. Send this to your developer.", "The address of the file redirects or asks to sign in."],
    steps: [
      { do: "Check that nothing else sends changes to IndexNow.", see: "Look at SEO plugins and at “Crawler Hints” in Cloudflare. If something sends already, do not switch it on." },
      { do: "Make a key and put the file in the main folder of the website. Tick the box and press “Check the file and switch on”." },
    ],
  },
  google_listing: {
    title: "Add the website to your Google listing",
    gain: "We will know your listing and your place in Google Maps.",
    missing: "Without a listing we do not know your place in Maps.",
    blocked: ["This Google account does not manage the listing.", "The listing is not verified yet.", "Google is reviewing the change. It may take a while."],
    steps: [
      { do: "Copy the address of your website." },
      { do: "Open the profile of your firm and start editing it." },
      { do: "Paste the address into the “Website” field (Witryna) and save." },
      { do: "See the last reading of Google Maps.", see: "A change shows only after the next reading." },
    ],
  },
  openrouter: {
    title: "Connect OpenRouter",
    gain: "Echolot will read pages and answers, within your limit.",
    missing: "Without OpenRouter we cannot read the answers of assistants.",
    blocked: ["The account has no credit. Top it up.", "A key is shown once. Replace a lost one with a new one.", "Another OpenRouter account is signed in."],
    steps: [
      { do: "Open the list of keys and make a new one." },
      { do: "Name the key and type a limit in US dollars.", see: "To renew the limit every month, choose “Monthly”." },
      { do: "Press “Create” and copy the key at once.", see: "You will see it only once." },
      { do: "Paste the key and press “Check and save”. Then choose a model." },
    ],
  },
  dataforseo: {
    title: "Connect DataForSEO",
    gain: "You will measure positions and answers of AI assistants.",
    missing: "Without DataForSEO we cannot measure anything.",
    blocked: ["The API password is shown only for 24 hours after sign-up.", "It is not the password you sign in to their website with.", "The balance of the account is empty. Top it up."],
    steps: [
      { do: "Open the page “API Access” and copy the API login." },
      { do: "Copy the API password.", see: "Not shown? This button sends it to your email." },
      { do: "Paste the login and password, then press “Check and save”." },
    ],
  },
  google_client: {
    title: "Set up a Google OAuth client",
    gain: "You will connect Search Console and Analytics with “Connect with Google”.",
    missing: "Without a Google key we cannot read Search Console or Analytics.",
    blocked: ["This Google account has no rights to the project in Google Cloud.", "The error “redirect_uri_mismatch” means the address differs. A change works after minutes, sometimes hours.", "No data? Turn on the Search Console API and both Analytics APIs in the project."],
    steps: [
      { do: "Copy the redirect address of this app." },
      { do: "Open the client of the type “Web application” and add the address under “Authorized redirect URIs”.", see: "Press “Add URI”, then “Save”. With no client, start with “Create client”." },
      { do: "Under “Test users” add the account you will connect with.", see: "“Add users”, then “Save”. In testing, access lasts 7 days." },
      { do: "Paste the client ID and secret, press “Check and save”. Then “Connect with Google” at the connection of the website.", see: "Secret hidden in Google? “Add Secret” makes a new one." },
    ],
  },
};
