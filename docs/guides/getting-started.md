# Getting started

From an empty instance to a colleague who is signed in.

1. Start the app, as the [README](../../README.md#run-it-locally) shows. On a server set the variables from
   [environment.md](../reference/environment.md) and use `compose.yaml` alone.
2. Make the first account. It becomes an admin:

   ```
   docker compose exec web node cli.mjs create-member --email you@example.com --name "Your Name"
   ```

3. Open the app and sign in.
4. "Connect the tools" opens. Type the API login and password of [DataForSEO](https://app.dataforseo.com/api-access), the
   source of search results, maps and answers of assistants. Echolot checks them with a free call before it saves them
   encrypted, and shows your balance. Under it paste a key of [OpenRouter](https://openrouter.ai/settings/keys), the language model
   that reads pages and answers. Set a spending limit on the key there. The list offers only models that answer in a fixed
   form at a provider that keeps nothing; before one is saved for reading, "Check the model" compares it with a person on invented answers (about 40 paid requests), and saving asks it a tiny question. You can skip this and do it later in App settings, Tools; only measurements that need
   the tool wait for it. [Connect the tools](connect-tools.md) goes through each of them step by step, Google too.
5. On the page "Sites" choose "Add a site" and type its address. Echolot reads the site map and up to eight pages, twice each
   (without JavaScript, as most bots of assistants do, and with it), and proposes the brand, the market and the competitors
   with the reason for each. No competitor is ticked for you. What it read is a short list: press "All of it is right", or
   open "Correct" to change a field first. You may close the page while it reads. A site that cannot be
   read, or a tool that is not connected, does not stop you: the fields stand open, and you fill in the profile yourself.
   Until audit zero starts, the menu shows the four steps of setting up (Website, Firm, Data, Questions) and what is done;
   the other pages join it when they have something to show, the tasks after audit zero.
6. The next step connects the data from Google, which you may skip; the other sources wait closed under "Other sources,
   can wait". Then press "Collect questions". Echolot reads what people search for and ask Google about your services
   and proposes 15 to 20 questions in three groups. "Edit" opens a question and shows where it comes from. Correct them, add
   your own, or open "Question bank" and paste questions from customers' e-mails and calls. Questions that a customer of yours would not ask are set aside; the page
   shows them with the reason, and you can bring one back. The list above the button says what still breaks a rule. "Approve and
   start audit zero" freezes the set as version 1 and starts the measurement; "Only approve" leaves the start for later. A
   later change makes version 2. Before the start, under the button and in the dialog, the app says what the language model
   will cost, about, the [limit](#what-the-language-model-costs) at which it stops, and what the last audit zero cost at
   DataForSEO.
   Audit zero is measured once for a site, may take a few hours and uses your DataForSEO and OpenRouter accounts. When it
   ends, the overview opens with a sentence on how often assistants recommend your firm. Under it stand three figures
   (recommendations, the first ten in Google and the score), the way from an answer to a recommendation, the questions at which it is recommended least and
   the five stages, with the next step and its button "Go to task 1" beside the figures. Press a figure to see what it is counted
   from; everything else about the numbers is folded under "Where these numbers come from". "Get the PDF report" at the top opens the whole report; "Save as PDF" there opens the
   print of your browser.
   To try the setup out before that, run `docker compose exec web node cli.mjs measure --site <address> --kind trial`. A
   trial gives a score and proposes no tasks. The page "What AI says" links to the answers, which show what came back, word for word.
   The model from OpenRouter then reads the answers. The page "What AI says" has three parts. "Whom they recommend" shows
   how many answers recommend your firm, for each assistant and each question, "What they say about the firm" which
   statements are wrong, and "Whom they cite" which websites the answers come from. Under "What they say about the firm"
   the tab "To decide" lists the wrong statements that you have not judged yet: press "Settle" beside one. Under "Where the
   name appears" say which mentions are of another firm. The facts themselves are corrected on the page "Facts". After audit zero the page "Questions" opens on "Question map", which
   shows what the website and the assistants do with each question; the set and the bank are the tabs beside it.
   The model was compared with a person before it was saved; [`model check`](../reference/cli.md#model-check) repeats it.
   The same measurement asks your website as a browser and under the names of the assistants' bots, and the page "Overview" then
   shows five stages: whether search engines hold the current version, whether your firm shows up where customers search,
   whether bots can read the website, whether its pages can be understood, and whether they give a reason to cite them. Press
   a stage to see its tasks; its evidence, what stops it and what could not be checked, is under "Why these verdicts". In the fourth one, open a page to see its card with the sentences behind the
   points; a point that the model judged can be changed and the change undone.
   For that DataForSEO also measures pages with Lighthouse, takes pictures of them and, at most once a week, walks through
   up to 500 addresses of the website. All of it is charged to your account. [How the results are
   counted](../methodology.md).
7. Optional: in App settings, Instance, save the mail server. Echolot signs in to it before it saves. Without one, invites
   work as links that you pass on yourself, and there are no password reset links by email.
8. In App settings, Team, type your colleague's email, choose a role and your own password, and make the invite. The link is
   shown once and works for 48 hours.
9. Your colleague opens the link, types a name and a password, and is signed in.

Where something is not connected, the screen links to a tutorial. All of them are under "Tutorials" in the menu of a site.

## Roles

| | Admin | Member |
|---|---|---|
| Own name, language, password, sessions | yes | yes |
| See who is in the team | yes | yes |
| Add sites, change their profile, facts, questions and page points, download a site's data, start a failed run again | yes | yes |
| Remove a site with everything stored about it | yes | no |
| Invite, change roles, remove and restore access, temporary passwords | yes | no |
| Make and withdraw a connect link for the owner of a website, confirm settings looked at by hand | yes | yes |
| See the state and cost of the tools, the reading limit and what each run cost | yes | yes |
| Say whether a change of the website was planned | yes | yes |
| Start the next round | yes | yes |
| Set the reading limit, raise it for a stopped run, have the measurement repeated, set the threshold of the alert | yes | no |
| Connect, disconnect and resume a tool, mail server, background work, history of access | yes | no |

Nobody changes their own role or access, so an instance always keeps an admin.

## Do a task

Open a task from "Tasks", where tasks of one kind stand in one row that opens, or press "Go to task 1". The page shows what was found, then three steps: what to copy (a
confirmed fact or a question of customers; where nothing is ready, what to change), where to put it, with buttons that open
the page or the panel, and "Done, check it", which reads the website again. Where the app cannot look, the button is "I did
it". Under "Who will make the change?", "Somebody else" gives a message ready to send and a longer version for Claude Code;
a task for a developer opens there.

A task that needs an answer asks first. When two or three versions are known, press the true one: it is saved in the facts
about the firm, or, when the facts hold several, the others are marked as no longer true. When none is known, answer in
"Facts". Why the task is there, what was found and what happened are folded under the steps. "This is not for me" takes the
task out of the queue, and you can restore it.

## Go through a round

After audit zero the app takes up to three tasks as round 1. The overview and every page of the site name the next one.

1. Close each task: do it, or take it out with "This is not for me".
2. The overview then says until when there is nothing to do. "See what we check" shows whether Google, Bing, bots and
   assistants came back to the changed pages. A source that is missing has a link to connect it.
3. The result needs a new measurement, so an admin switches on "Repeating the measurement" on "Cost and rhythm". Without it
   the round has no date.
4. When the result is there, open it: one line for each task with the numbers before and after and the verdict. "Start round 2"
   takes the next tasks. You can also stop here; measuring goes on.

[Rounds](../methodology.md#rounds) says how a verdict is reached, and
[Comparing two measurements](../methodology.md#comparing-two-measurements) when a difference counts.

## Follow positions in Google

Open the page "Google" of a site and choose "Propose phrases". Leave the phrases that matter marked, move those that only
inform to "Advice", and approve. The first reading starts at once; later ones start at six in the morning in the site's time
zone: every day for the first 7 days and for 7 days after a change on the website, otherwise on Monday and Thursday. Each phrase
is one paid question to DataForSEO at each reading. For a firm with customers in one city ("local
services" with a city in the profile) the first 20 phrases of the offer are also read in Google Maps: one more paid question for
each of them at each reading (two when the answer fails), and one search for the firm's listing a week. Approve the list before point zero: only then do positions have
a "before", and after point zero that list stays as it is.

A place appears after seven days with a reading within 28 days. The page begins with how many phrases are in the first ten
and how many stand lastingly higher or lower than at their reference. In the table, phrases that got worse come first. A phrase
opens the days it comes from, the last reading, who is above and which page Google shows; there you can also assign it to a
question of customers or press "Stop following". "Add a phrase" is folded under the table. Clicks beside the phrases need
Google Search Console.

Maps are the second tab of the page, once phrases are read there.

Maps need to know which listing is yours. Put the address of the website in the listing in Google Business Profile, or keep both
the phone and the address in the facts about the firm. Without them the page says that no listing was found. If you want Maps in the
comparison, start point zero after seven days with readings in Maps too.

The page "Listing and reviews" shows what differs between the listing and the facts, which reviews wait for an answer and what
customers write about. Press "Read the listing and reviews" once after point zero. The reading is paid and then repeats every
week: one question for your listing, one for each of up to three firms that lead Maps, and the reviews, priced for every ten.
Echolot drafts replies but cannot post them: correct a draft, copy it and paste it in Google Business Profile.

## Follow changes and alerts

Once audit zero has ended, "Changes and alerts" in the menu shows whether the website answers, the open alerts and every
change the app saw, with the number of open ones beside its name. The list opens on "To decide". The same change on several
pages is one row that opens. Press "Decide", read the text before and after, add a note if you like and choose "Planned" or
"Not planned"; either closes the alert. "Decide all" does it for everything that waits, for example after a relaunch. Any member can do this, and change it later. The overview
says what is new "Since your last visit".

To have the whole measurement repeated, an admin opens "Cost and rhythm" and sets "Repeating the measurement" to "After
changes and every month". The dialog shows the first date and the cost before anything is switched on. See
[Repeating the measurement](../methodology.md#repeating-the-measurement) and
[Watching the website](../methodology.md#watching-the-website).

## Is background work running?

App settings, Instance shows the last report of the worker, the jobs that wait and those that failed. A failed job can be run
again there. "Background work has been silent" means that the worker container is stopped or cannot reach the database.

The page of a site says the same about that site: its mark pulses while the worker reports, and stands still with the time
of the last report when it does not.

## When a tool stops

An empty balance, a used-up limit or a refused password or key stops every measurement that needs the tool, so that nothing is asked in vain. The
page of the site says why, and App settings, Tools has the button "Resume" for when the reason is gone. Runs then go on where
they stopped: what was paid for is not asked again.

App settings, Tools also shows what each tool charged this month, in total and for each site, in US dollars. The amount is
information and stops nothing; a daily limit can be set in your account at
DataForSEO, and a limit on the key at OpenRouter.

## What the language model costs

One run may spend at most 1.00 US dollar on the language model. An admin sets another amount, from 0.01 to 1000, in
App settings, Tools under "Highest cost of the language model in one run". The limit counts every question that one run puts to the model: reading
answers, and also reading the website, wording and sorting questions and judging pages. A run keeps the limit it started
with; a new amount holds for the runs that start afterwards. The questions to the assistants are paid to DataForSEO and are
not under this limit.

**Before a start.** An "Estimated cost of the language model" stands in the dialog that starts audit zero, in the one after
"Read the answers", "Read again" or "Read point zero again", and in the one after "Run again" for a run that reads answers. The page "Cost and rhythm"
shows it for the next measurement. It is counted from the size of the work and the prices of today, without the discount for repeated
text. It says whether it comes from earlier readings or is a first guess, and warns when it is above the limit. When no model
is chosen or its price is not known, it says "no data".

**At the limit.** A question is sent only when the most it could cost still fits under the limit, so a run stops before the
limit is passed, possibly with a part of it unspent. What was read stays, and the steps that do not depend on the stopped one
go on. The run waits, and the page of the site says why, with the link "See the cost and the limit". While a measurement is under way or
waits like this, its answers cannot be read in another run: "Read the answers" is refused until the measurement ends.

**To go on.** On the page "Cost and rhythm", the box "Stopped at the limit" shows how much is done and left, what was spent
and the limit. An admin types a higher amount (twice the old one is proposed) and presses "Raise the limit to … and finish".
The work goes on by itself within a minute: only the rest is read, and nothing is paid for twice. The new amount holds for
that run only.

**Cost and rhythm.** This page of a site also shows what all runs cost, the last measurement and the most the language model
may take in the next one. Its table lists what each run cost, the newest first. Open a row to see how much of it went to
DataForSEO and to OpenRouter, each job with its calls and cost, and for the language model the tokens read, written and taken
from the cache. "At least" means that the cost of some call is not known. Readings of positions in Google are not on the list; the sum
of everything is in App settings, Tools. "Where these numbers come from" also says what starts by itself: the assistants are asked only when a
person starts a measurement or an admin has it repeated, approved phrases are read in Google every day at first and after a change on the website, otherwise on Monday and Thursday, whether the website changed is looked at every day and when
somebody opens it, whether it answers every 5 minutes, and visits of bots arrive as the server sends its logs.

## New topics

After audit zero the menu of a site has the page "New topics". "Find new topics" makes the first list; the highest cost at DataForSEO
stands under the button. Each row is one need of customers with the phrases that mean the same. Open it to read what to do
about it and why, then add it to the tasks, follow its phrase in Google, or skip it with a reason. "Check one topic" looks at one topic that you
type, for a fraction of the cost. When the measurement repeats itself, the list comes back every month; turn the repeating off on the page
"Cost and rhythm".

## Behind a reverse proxy

Open pages receive news from `/api/live` as server-sent events. The proxy must pass them on at once: no buffering or
caching of that address, and an idle timeout above 30 seconds. The app sends a line every 15 seconds and the header
`X-Accel-Buffering: no`, which nginx respects. A page whose connection breaks connects again by itself.

## How long data is kept

Raw answers of the tools are kept for 24 months, those of point zero for good; the cost of each call stays after them.

Events of runs become daily counts after 12 months; those of point zero stay. "Download the site's data" gives one JSON
file with everything stored about a site.
