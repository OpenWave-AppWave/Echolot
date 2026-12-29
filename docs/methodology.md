# Methodology

What Echolot measures and how to read it. This page describes the method; the README says which parts already work.

## Five stages

An assistant that answers a buying question searches the web, picks results, fetches pages, reads passages and cites
some of them. A site can drop out at each step:

1. **Index:** search engines hold the current version of the page.
2. **Candidate:** the page or the business listing ranks for the question.
3. **Fetch:** a bot that runs no JavaScript gets the content.
4. **Understanding:** a passage makes sense on its own.
5. **Citation:** the passage has a fact others do not have.

The stages work in order. The lowest stage counted from the top is the bottleneck, and work starts there.

## What a site says about itself

- The home page, the offer, about, pricing and one post are read, chosen from the site map and the menu.
- A page is read without JavaScript and with it. Words that appear only with JavaScript do not reach most assistants' bots.
- A fact counts only when its sentence is on the page, word for word. A number that is not in that sentence is dropped.
- Two different prices, times, opening hours or phone numbers for one thing are a contradiction and are shown side by side.
- "Not on the website" is said only when every page that should have been read was read.
- What a language model proposes about the firm is a proposal until a person confirms it.
- The firms that Google shows for the services are proposed as competitors, with the count of searches where each one
  appeared. None is ticked in advance: a member chooses.

## Which questions are asked

- A set has 15 to 20 questions: 4 or 5 name the firm, 7 to 9 look for a firm without naming ours, 4 to 6 ask about the
  service. At least two ask for a price. A question that looks for a firm and has our name or a competitor's in it is
  refused: it would give the answer away.
- Every question shows its source: a phrase people type in Google, a question from "People also ask", a search
  suggestion, the firm's profile, a customer, or the team. A language model only words questions from these sources; code
  drops a question without one, or with a number the source does not have. A question reworded into another one becomes
  the team's. Without a model the wording comes from patterns, and the page says so.
- Demand is the median of the last 12 months for the whole country, as Google Ads counts it. A month far from the others
  is marked and does not move it. Fewer than six months is "no data".
- The volume of questions to assistants is an estimate by the data provider. Where it has none for a country, the page says
  so; the number of another country is never shown.
- Questions outside the set stay in a bank. Two forms of one question are one entry.
- The bank's list holds only what a customer would ask before buying: about a service, the place, the price, the choice or
  the risk. A question with a phone number or an e-mail address, one that asks what somebody earns, one that names a firm
  on record as a competitor, and one that has nothing to do with the firm are set aside. Code decides what it can; the
  reading model sorts the rest, 30 to a request. A question nobody has sorted yet starts no new work.
- A set-aside question is shown with its reason and a member can bring it back. It starts no new work, and a task that rested
  only on it is withdrawn. One that assistants were already asked stays in that report, labelled, outside the counts for the
  website.
- Services stand in the order of demand, each by the median of its most searched phrase. The price of a click stands beside
  it and only settles a tie. A median of 0 with searches in some months is called seasonal. One is called unsearched only
  when every month of every phrase is 0; when a phrase has no count, there is no data.

## How answers are measured

- The set of questions is approved once and frozen. A changed set is a new version; versions are never mixed.
- Buying questions are asked three times per platform, because answers differ between attempts. Presence is a fraction.
- The spread between repetitions at point zero is the noise. A later change inside it is not reported as a change.
- Country, language, city, date and model are stored with every answer, together with its text and sources.
- An error, an empty response, a request to sign in, an opening that nothing follows or a text cut off
  half-way is broken. It is asked once more; if it is
  broken again, the question has no answer on that platform. It is never counted as "the site is absent".
- A text that breaks off without any mark of it cannot be recognised: no assistant says why its answer ended.
- An assistant that searched and names no source is asked once more. If it does so again, its answer counts: about a firm
  it does not know there is nothing to name.
- When Google shows no AI answer to a question, that is a result of its own, not an error.
- A platform gets two questions first. If neither gives a usable answer, the rest is not asked and the run names it.
- ChatGPT and Gemini are read in their real interface, Google's answers on its results page for a phone. Claude and
  Perplexity are asked through the model's API, which may answer differently from the app. Every answer says which.
- Every question is asked with web search. Questions with the firm's name are also asked without it, to see what the model
  remembers. Perplexity always searches, so it has no such answer.
- A country or a language that a platform does not support is not replaced with another one: the platform is not asked and
  the page says why.
- A source that an answer names is kept apart from a page the assistant only found.
- A stored answer cannot be changed. What is concluded from it can be computed again.

## How answers are read

- Code finds the firm's name in an answer, in every form of Polish declension. A name that is an ordinary word counts only
  when it is written as a name and the city or a service stands near it. A list of firms "not to be confused with" takes
  their mentions out of every stored answer at once.
- A language model reads each answer: who is recommended, how the firm is treated and what is said about it. A name or
  a quote that does not stand in the answer is dropped. The model and the version of its instructions are kept with the
  reading; readings of two versions are never put side by side.
- An answer in which nothing speaks of the firm is read without the register of facts: the model is not told who asks, and
  lists only whom the answer recommends and which amounts it gives. Code decides which answers these are: no name of the
  firm, no card of it and no link to its website, in the text or among the cited sources. A name that nobody can place
  counts as the firm's here, and a person's word that an answer is or is not about the firm goes first. When a new name or
  such a word later makes the answer the firm's, it counts as not read until it is read in full.
- A register of up to 60 rows goes to the model whole. From a longer one go at most 60 rows: one of every type of fact,
  then those that share numbers and words with the answer.
- Older answers are never read again by themselves, also after a change of the model or of its instructions. When a person
  starts the reading again, it reads the answers of the newest measurement only, and an answer already read with the same
  model, instructions and facts is not paid for again.
- After a change of the model or of its instructions nothing is compared with point zero until the new pair has read all
  of its valid answers; up to a tenth of them may fail. The same model under another dated name is another model. A return
  to a model that has read them all needs the same request, and pays for nothing: websites whose kind is not known are
  left to the next ordinary reading. A person starts that reading. It compares the answers with the register as it stood
  when the earlier reading ended, and with the pages and the listing of that day; without that listing ratings and review
  counts get no verdict. Until it is done no other reading of these answers starts. Once it is whole, the score of point
  zero is counted again as a new version that names the model, and the earlier one is kept. The screen shows both readings
  side by side without a difference between them: that may come from the model and not from the firm. When the same model
  and instructions failed on more than a tenth, other readings still start, and only what is missing can be read again. An
  answer of point zero that failed or was never read stays so, whatever an ordinary reading finds later: that one is held
  against the facts of its own day. Only a reading of point zero that a person asks for fills it, against the facts of the
  earlier reading. It pays for nothing that point zero already has with the same model and instructions, nor for an answer
  that they had read without the register before it was asked for. An answer that point zero read itself and that became
  the firm's afterwards is the exception: the first later full reading by the same model and instructions stands in for it.
- One request asks about up to 25 websites of a kind that code does not know, or about up to 30 questions of customers, when
  they are sorted or looked for on the pages. A website that the model leaves out of its answer, or that was in a request
  it refused or answered in a wrong form, is asked about alone. So is one whose titles name a type of website, such as
  "ranking" or "opinie", or whose titles or addresses name another of the websites asked about: what one owner writes must not
  decide about another website.
- An answer that says it does not know the firm is not a presence. A warning is not a recommendation. A website named only as
  a source is not a mention of the firm. A refusal, an unread answer and a name nobody can place are counted apart.
- A statement is compared with the register of facts, after the pages behind it were read again. It is correct, out of
  date, incomplete, not on the pages that were read, or about another firm. "Correct" needs the same numbers. Without
  something to compare it with there is no verdict. Ratings and reviews are compared with the listing in Google.
- "Invented" and "out of date" are said only after the whole register was looked through. Code looks first for a row that
  says the same, such as the same amount and terms for a service that the words name. When it finds none and the model saw
  only a part of the register, the model is asked about that statement with every row. Without a clear answer the statement
  gets no verdict: "It could not be compared with the whole register." A row whose sentence is no longer on the page takes
  "invented" away and leaves the statement without a verdict; it never proves "out of date".
- Code settles a statement by itself only when its words name the subject of that row and of no other row of the same type.
  When one sentence speaks of two people, two services or two sets of hours, the verdict of the model stays.
- Statements that were not compared with the whole register are left out of the figure of correct facts, and their number
  stands beside it. The next reading that a person starts asks about them again, and only about them when nothing else changed.
  Reading point zero again does not: it asks only about answers that the model has not read.
- No answers are read separately while a measurement of the site is under way, also when it waits at its limit.
- Every verdict is a proposal. A person confirms or changes it, and their word stays when another model reads the answer.
- Answers with a web search and answers from a model's memory are counted apart and never added up.
- Every figure is a count and what it is counted from. A figure about buying questions is shown only when some question has
  three read answers.
- A competitor is a firm that a member chose, or one that the answers recommend in at least two different buying questions
  and that is neither ours nor a portal. Without one there is no share of recommendations on the screen, in the report or in
  the gate, and the agent brief has no list of competitors. A comparison of pages needs a chosen firm.
- A price that a model calls out of date counts as correct when its amounts and terms equal those of the register.
- A first place is a figure only from 30 answers, 3 that cite the website and 2 assistants. Below that the raw counts stand
  with the reason. "How it is counted" next to a figure opens its meaning, unit, date and the stored rows behind it.
- The provider's database of mentions counts words in answers it once collected. It stands apart and is in no figure.
- A model can be saved for reading only after it was compared with a person on 33 invented answers and agreed on at least 90%
  of recommendations and of facts. The answers are read the way a measurement reads them, with the short reading of an answer
  without the firm and the second question about a long register. The newest check counts, for the instructions of today and
  the dated name of the model. A model that was saved before stays, and App settings, Tools says that it was not checked. The check
  covers reading answers only, not reading websites, cards of pages or topics.

## Whether search engines hold the website

- Google is asked for the website by its address and by the name of the firm, alone and with its main service or city. It is
  called missing only when none of them shows it, both searches with the name were answered in full and the address search
  did not break off. An empty or half answer is "not known", never "not there". The number of results that Google gives is
  an estimate and proves nothing.
- A finding that something is missing or broken does not stand against a stored reading that shows the opposite: a daily
  position, impressions or an inspection in Search Console, a source of a Google AI answer, Bing, a Copilot report, a
  verified visit of a bot, a sitemap that was downloaded. The check is then "not known" and names the readings. What the app
  saw on the website itself is overruled only by something that happened later. "Done, check it" reads the website now and
  takes no stored reading for it.
- Titles shown by Google and by assistants are compared with the pages as they are now. A title is old only when it holds a
  word that stands nowhere on the page any more. A title that Google made of words from the page is no flaw.
  Where a script fills in the page, or the page was first read after the title was, there is no verdict on it.
- Every own page that assistants cite is opened once, up to 100. One that is gone (404 or 410) is a finding.
- Bing read through a data provider is noted and concludes nothing. It is not bought where Bing Webmaster Tools are connected.
- Until Bing Webmaster Tools are connected, this stage is never said to work. Once they are, a copy in Bing is held as follows:
  - Its API gives no title, so only a person can say that Bing is current: somebody copies the title from Bing for each offer and
    pricing page. It is compared with the title of the page read within the last 24 hours. It counts for 90 days, or until the
    title of the page changes, and what counts for a measurement is what was known when it ended.
  - A copy is old when the person copied a title the page had before, or when Bing last came before a reading that still showed
    the earlier title. A visit after a change proves nothing about the title. Neither does one between the last reading with
    the old title and the first with the new one, because the moment of the change is not known.
  - A copied title that is neither today's nor an earlier one is no finding: Bing may write its own.

## Whether the firm is a candidate

- Up to 12 buying phrases are read once in Google on a phone, in the firm's city. A place is shown as a range, because it
  changes from day to day. With fewer than 8 phrases read there is no verdict.
- The verdict depends on the kind of firm. It works when at least half of the chosen phrases show the firm among the first
  five results or on the map. The automatic reading of a phrase from the days around the run counts as well. A local firm also needs one listing with at least the median number of reviews. A personal
  brand also needs a profile that its website names.
- What fills the first ten is told by the address, the title and the kind of the website. A model is asked only about
  websites that code cannot place, and a person can correct it.
- The median of reviews counts other listings of the same category within 20 km and in the same city, at least 5 of them,
  and only when all of them could be read.
- A listing is the firm's own when it leads to its website, has its phone, or has its exact name at its address. The same
  name alone is never enough. A listing is called missing only when the live results show none either and nothing with a
  similar name could be the firm's.
- Figures from the provider's databases are called estimates. When a database does not know a website, the page says so
  and shows no zero.
- Links count by domain, without those that pass no weight on and those that look like spam. They change no verdict, so
  accounts with and without that part of the provider can be compared.
- A first picture of each competitor's website is kept for later comparison: its sitemap and up to 8 pages. Echolot comes
  under its own name, at most once a second, and stays out of what robots.txt closes to it.

## Whether bots can read the website

- A run asks for every studied page as a browser. It asks for the home page under the name of each of ten bots of the
  assistants and search engines, and reads robots.txt, the sitemap and an address that does not exist. One website is asked
  at most once a second.
- The page without JavaScript and with it comes from the data provider's reader. Missing headings or amounts are a finding.
  Fewer words alone are a guess, because a cookie notice does the same.
- robots.txt is read the way crawlers read it (RFC 9309). A bot with a group of its own reads only that group.
- Google-Extended, llms.txt and Markdown versions are noted. They never change the verdict.
- While a browser gets the home page, any other code than 200 under the name of a bot counts as a refusal. The provider's
  reader counts as a second place only when a browser gets in there too.
- A page that answers with an error is a finding of its own and does not keep the other pages from being judged.
- A sitemap that failed, a question "are you human" and a robots.txt with more than 2000 lines are "not checked", not
  "missing". Structured data that are not in the HTML are "not checked" too, because a script may add them.
- Amounts with and without JavaScript are compared on one page. Headings about cookies and privacy are left out.
- An answer under a borrowed name says "no block seen" and nothing more: a firewall knows bots by their address. Only the
  logs of the server prove that the real bot gets in.
- From the logs, only confirmed visits of search engines and of assistants answering a person count, over the 28 days before the
  run ended, from the logs that were there when the run began. A bot is refused when its last two answered requests for pages
  both got 401, 403 or 429. A refusal counts only on a public page: the home page, a page the run opened, or one that a confirmed
  bot got; a closed page refuses everybody. That is a finding, and a refused bot of a search engine counts in the verdict like one
  refused under a borrowed name. Bots that train models are left out.
- A refusal under a borrowed name is set aside, bot by bot, when the real bot got a page from 7 days before the run to 2 days after.
- The verdict is one of: works, partial, gap, needs access. A website that did not answer gets none. What could not be
  checked is listed, and the list is never empty.
- Next to the verdict stands a stricter test: nothing seen keeps bots out, every studied page opens, nothing differs without JavaScript, and the facts
  on the website agree. What was not measured is "no data".
- Every finding names the tool, the time, the address and the name it was asked under, and its raw answer is kept.
- Opening the page of a site starts a free look at its studied pages, at most once in five minutes. It is no measurement
  and changes no verdict; what it records is under [Watching the website](#watching-the-website).

## Whether the content can be understood and cited

- Every studied page gets a card with twelve criteria of 0 to 2 points. A model proposes six of them with sentences of the
  page. Code looks every sentence up on the page and drops the points of one that is not there. Code counts the other six
  and the sum. A person can change what the model proposed.
- A criterion that nobody could judge is neither met nor missed. A page meets the card when it has 85% of all points even
  with those counted as nothing. It misses the card when it stays below that even with those counted as met.
- What only the model misses on a page is a question for the owner, also when it alone keeps a card under 85%. A finding
  needs something that code can show.
- "No remarks" is said only when every studied page was read. A page of fewer than 30 words without scripts was not read:
  that it shows nothing is said by the stage about bots.
- When the model saw only a part of a long page, nothing is said to be missing from it.
- The length of a title or a description is guidance. Only a missing one counts against a page.
- Typography is judged in Polish and praise without cover in Polish and English. In other languages neither is judged.
- Prices in structured data are compared with those of the same service, in the same currency. A sentence or a table row
  that names the service counts before the heading over it. "From" and a range agree with a price inside them. A net or
  hourly price is not compared with one that does not say so. Without the name of the service a difference is only a
  question, and a price without a currency leaves the check open.
- Files for machines, such as Markdown versions and llms.txt, are held against the pages in the same way.
- When an assistant gives a wrong value, it is first looked for on the website's own pages. "Nothing wrong" is said only
  when every answer of the run was read.
- Lighthouse measures accessibility and speed on a phone. The first full measurement and each repeated one take the middle of five,
  others one, and the page says how many. Speed changes no verdict.
- The walk through the website follows its links and its sitemap, up to 500 addresses, two seconds apart, at most once
  a week, and only where robots.txt allows it. What it finds is reported even when it stopped early. That nothing is broken,
  repeated or unlinked is said only when it ran out of addresses; unlinked pages also need the whole sitemap.
- Tab stops, visible focus, sideways scrolling and repeated page descriptions are not measured, and are always listed as
  not checked.

## Whether there is a reason to cite the website

- Up to three competitors that assistants cited are read, one page each: the one cited most. Echolot comes under its own
  name and stays out of what robots.txt closes to it. Their sentences are shown as evidence and go nowhere else.
- A cited page that shows no text is left out of the comparison, and one that robots.txt closes is not measured either.
- Something that no cited competitor has means a price, sentences with figures, opinions or what sets the firm apart. When
  only the model sees the last one, it is a question until a person agrees.
- Accessibility and speed are measured on the home page and the first three offer pages.
- What at least two cited pages have and no own offer page has is a finding.
- Each question of the bank is held against the pages that were read. It counts as answered when a sentence near the start of a
  section answers it with a fact. The model names the one page that answers best, so the sheet of another page says only
  that it was not chosen. A question that was not checked is not called unanswered, and neither is one when the model
  did not get the whole text of the pages.
- A figure means an amount, a time or a quantity of the offer: not an address, a registration number or a founding year.
- The stage works when the offer has numbers and something that sets the firm apart, has nothing less than the cited
  competitors and at least one thing that none of them has, and assistants cite the website.

## Score, bottleneck and what to do

Each stage gets 0 to 3 points from fixed rules; no language model takes part in counting them.

| Stage | 0 | 1 | 2 | 3 |
|---|---|---|---|---|
| Index | not in Google | an old title in Google | current in Google | current in Bing too, and assistants cite today's pages |
| Candidate | in no result and few reviews | single phrases | a part of the chosen phrases in the first ten, or reviews at the median | the chosen phrases rank and reviews are above the median |
| Fetch | bots get nothing | a serious flaw or a blocked bot | small flaws | the whole list is in order |
| Understanding | no structure or broken data | headings only | most of the card of the offer, valid data | nearly the whole card, data that agree, no barrier |
| Citation | no figure and nothing of its own | facts without a price | prices and the process | facts the cited pages lack, and the website is cited |

- The score is the sum of points weighted 20, 25, 20, 15 and 20, on a scale of 100. For a local service the second stage
  weighs 30 and the fourth 10.
- A check that could not be read is taken at its worst and at its best. A stage has points only when both give the same,
  and the score exists only when every stage has points. A missing reading is never counted as zero.
- At the first stage a website that is current in Google has its two points. What nobody could see in Bing, or in answers that
  do not cite the website, keeps only the third point away and is called "not checked", not a flaw. This came with version 2 of the
  rules; a score keeps the version it was counted with.
- The words follow the points at both ends: 0 points reads "gap", also when the cause is broken structured data.
- The bottleneck is the lowest stage counted from the top. While a lower stage could still be hidden in what was not
  read, none is named. A stage that only somebody with access can check whole is not called a flaw: the sentence says
  what is missing and why.
- What the answers show becomes a task only when at least two different questions and two platforms show it.
- A task is one matter on one place, and it stays the same task across measurements. "Do now" shows at most three;
  the page "Tasks" holds the whole queue, the tasks on hold and the closed ones, each with its date and reason.
  Cheap changes stand last. While the first or third stage has no points at all, work on the fourth and fifth waits.
- The menu counts only what is yours now: the tasks of now that are not closed, and the open alerts. Nothing beside a name means none; a
  count that could not be read is said in words. Wrong statements, contradictory facts, pages out of the index and missing
  connections stand on their own pages.
- The page "Tasks" shows tasks of one kind as one row, which opens into its places. That merges nothing: each task keeps its page,
  its place in the queue and its history.
- "Done, check it" reads one page again and answers for that page only. It never changes a score: the next measurement
  does. What the app cannot see it takes on your word and says so.
- A task leaves the list only when its check came out fine, or when it rested on a wrong reading: its question is set
  aside, a reading from the same days shows the opposite, or a recount finds that the old reading was empty, incomplete or
  wrong about a price. The last kind is withdrawn: it stays in the history with that cause and gives no instructions. What
  could not be read keeps the task with its old date, and so does a finding that only a later sign speaks against, such as
  a later visit of a bot: the website may have been mended since.
- When the rules of reading change, stored results are counted again from what is stored; nothing is measured anew and no
  provider is asked. The result, the report and the brief say the day it was counted again. The earlier score stays stored.

## Audit zero and its report

- Audit zero is measured once for a site, with the approved questions. Its result is point zero, which later results are
  compared with. One that ended in part counts; only one that failed can be started again.
- A trial run has a score and evidence, and proposes no tasks. Advice starts after audit zero. No trial is made after it.
- The result begins with three sentences: how often assistants recommend and name the firm, with one quote; what stops the
  website; and the first task of today. Code writes them. The first counts answers to buying questions with a web search, and
  says "too few" until one question has three of them. It names the answers left out.
- The quote is one that code found in a stored answer; spaces, quotation marks and signs of formatting may differ. A wrong
  statement comes first, and a long one is cut at a word around the wrong value. The third sentence names the stage the task
  belongs to, with its points at point zero, and promises no result.
- Every figure of the report comes from that one run: its answers, its reading of them, the titles it read and its score.
  A later reading, also by another model, changes none of them; a correction by a person is counted in, and the score is then counted with the register and the kinds of cited websites as they are stored at that moment. Only when point zero
  could read none of its answers does the first later run that reads them speak for it. The same holds for one answer that
  was read without the register and has since become the firm's: the first later full reading with the same model and
  instructions stands in for it, and the score is counted again. A reading that left statements open is replaced in the same way by the
  first one that finished it with the same register. When an update of the app with new instructions cuts off the reading of
  point zero, the rest is not read by itself: the report speaks from what was read until a later reading, started by a
  person, has read all the answers, and from then on from that reading.
  The plan shows the tasks as they are on the day you open it, without the dismissed ones.
- The plan has three horizons: up to 2 weeks for changes with a real impact and little work, up to 6 weeks for the rest,
  and ongoing work such as reviews and places on other websites. Data of a page that still lacks its prices or facts wait.
- What is only a guess is marked "To confirm". Facts that are incomplete or about another firm stand apart from wrong ones.
- "What we did not check" is never empty. It lists the stages without points, the assistants that were not asked and why,
  the answers that did not come or were not read, the checks without a result and the access to ask for.

The report ends with the definition of done: eleven conditions of the work on a website, each "Verified", "Not verified" or
"Needs access", with what was seen and whether that is from point zero or from today. Code decides. Verified needs the whole
condition to be seen; a missing step, a partial measurement or an unknown part never counts.

### The agent brief

"Agent brief (.md)" on the report gives one file for whoever works on the website. It holds the register of facts with their
sources, the questions for the owner, the queue of tasks, what stage 3 found at point zero, the competitors the answers name
or cite, if there are any (names and addresses only), the phases of the work with prompts for five reviewers and for QA, what
not to do and what was not checked. Only a confirmed fact that nothing contradicts is stated; every other one is a question. Words
taken from a website or an answer are marked as data, not instructions. The instructions follow the platform chosen in the
profile of the site (Next.js or WordPress, otherwise general); it is never guessed. Figures come from point zero; facts and
tasks are those of the day of the download.

**Content briefs.** An open task about a question that the website does not answer has a brief, on the task and in this file:
the question and its source, how to answer it honestly, where it goes, the confirmed facts, the phrases with a proposed place,
the rules of a text that can be cited, the consents to have, and what will show that it worked. A section of an existing page comes
before a new page. A fact that nobody confirmed, or that something contradicts, is a question to the owner without its
value. The brief is a plan and holds no finished text.

## Where the assistants search

The report says only what each maker documents about its own product (checked on 24 December 2026):

- **ChatGPT:** OpenAI writes of "third-party search providers" and of its bot OAI-SearchBot. It names Bing only for ChatGPT
  Enterprise and Edu. That the consumer app searches in Bing is not documented by OpenAI.
- **AI Overviews and AI Mode:** the index of Google Search.
- **Gemini:** Google Search, documented for answers through the API.
- **Claude:** the list of Anthropic's subprocessors names Brave Search among others.
- **Perplexity:** a crawler of its own.
- **Microsoft Copilot for work:** Bing. Echolot does not ask Copilot.

What holds for an API or a plan for companies is not taken as true of the consumer app.

## Data from Google

A property may be wider than the website, such as a whole domain. Every report is asked for the pages of the site only:
its host, with and without "www.", and its path where it has one. A figure covers 28 days; until the stored data has all
of them, the screen says how many there are instead. One report keeps at most 50,000 rows a month, and a cut is said.

Search Console and Google Analytics are read through their APIs, read only: up to 16 months at the first reading, then
every morning. A figure is shown with its unit, the 28 days before it and the day the data reach. Where Google gave
nothing, the screen says "no data"; a day without data is not drawn. Raw answers are kept.

**Search Console** counts days in Pacific time; the newest day read is final data. Impressions in AI Overviews and AI Mode
are part of all impressions and are read from 18 May 2026, when Google began to report them. A day Google has data for
and no AI row is "no impressions". Google leaves rare and private queries out of the query reports, so sums by query are
lower than the totals. A query is about price when it has a word such as "cena", "cennik", "koszt", "price" or "cost"; it
is about the firm when it holds the firm's name or one of its other spellings.

Impressions are counted per page, because the report is filtered by page: two pages of the site in one result are two.
Rare queries are withheld, so none found means that Google reported none.

**Analytics** counts days in the property's time zone and is read up to two days back. A session is from an AI assistant
when its source matches this expression:

```text
.*(chatgpt\.com|chat\.openai\.com|perplexity|gemini\.google\.com|claude\.ai|copilot\.microsoft\.com|chat\.deepseek\.com|grok\.com|you\.com|phind\.com).*
```

The count is a lower bound: a visitor who declines cookies is not counted, and an assistant's app may not say where a
visit came from. An enquiry is one of the property's key events in a visit from a search engine (medium "organic") or an
AI assistant. A property without key events has no enquiry figure.

**Index.** The studied pages are inspected once a day. Only a verdict of Google that says a page is not held marks it,
with a link to Search Console where indexing can be requested; no verdict is "not checked". An inspection older than
seven days raises no alert. Which bots fetched a page, only the logs of the server say; see below.

**The test visit** is a person's own visit from an answer of ChatGPT. The first session from ChatGPT after the test
started is taken for it, though it may be another person's. It is looked for during 48 hours and, once found, taken out
of every count. **Two figures of enquiries** stand side by side and are never added: what Analytics counted in
a month and how many customers told the firm that an assistant named it.

**Before and after.** The report of point zero shows the 28 days before its measurement, held against the 28 days before
those. Each source counts its own days. It was read apart from the run and changes no score.

**Settings looked at by hand.** Some settings the app cannot read, such as whether Search Console lets the website into AI answers.
A person confirms each one and the day is kept. The app cannot see whether it changed since, and the report lists every
setting that nobody confirmed.

## Data from Bing

Bing Webmaster Tools are read every morning through their API, where somebody connected them. Raw answers are kept.

Bing counts by week. A figure covers four whole weeks and says how many of them Bing gave data for; the week that still goes
on is left out, and a week without data is a gap, not a zero. These figures are never added to those of Google and never drawn
with them. Bing gives only the top queries and pages of a week, so every sum is "at least", also that of queries about price,
and a query that is not on a list has no data. The average positions Bing gives are not kept, because they are means of a top
list.

**Studied pages.** Once a day Bing is asked about each studied page, at most 20 of them. The screen says one of three things
with the day of the reading: Bing does not know the address, knows it and has not visited it, or visited it on a day and got a
code. Whether it shows the page, Bing does not say, so neither does Echolot, and the figure of pages in Google's index leaves
Bing out. An empty answer or an error is "no data". A page that Bing does not know, or that answered it with an error, becomes
one task once there is an audit zero; the task leaves when a later reading finds the page in order,
or after 14 days without a new reading: then nobody knows any more, which is not the same as repaired.

**The whole website.** The fetches by Bing's robot are summed for 28 days: one page fetched twice counts twice, and the screen
says how many of the 28 days have data. The number of pages Bing counts in its index is one
figure for the whole website with its day, as Bing gives it. The sitemaps submitted in Bing are listed with Bing's own word for
the state of each. The titles Bing holds are not read: its API does not give them.
A person can copy them, see "Whether search engines hold the website".

**Citations in Copilot.** Bing counts how often Copilot and its AI answers cite the website, but gives it through no API. A
member exports the files of AI Performance and imports them on the page "Traffic and bots". A file is taken only when its columns are known:

| File | Columns |
|---|---|
| Days | Date, Citations, and Cited Pages if it is there |
| Queries | Grounding Query, Citations, and Citation Share if it is there |
| Pages | Page, Citations |

Bing does not document these columns, so the list is an assumption until a real export confirms it. A file with other columns, also
one from Bing in Polish, is refused with their names. So is a whole file with one line that cannot be read, dates that
can be read in two ways, or a page of another website. A share without the percent sign is "no data".

- A day has one row, of the newest file that holds it. The import says how many days it added and how many it changed.
- The files of queries and pages do not say which days they are of, so the member gives the period. Two such files overlap in
  a way nobody can count, so they are never added: the newest is shown, with the value of the one before.
- The figure is the sum of the last 28 days up to the newest day given, with the number of days that have data. A day that is
  missing between two files is named and not drawn. After 14 days without a new file the screen asks for one.

## Telling search engines about changes

Both channels are off until somebody switches them on, and what changed before that is not sent. Echolot changes nothing on the
website: it only says which addresses changed. An address waits while its newest change is later than the one its last accepted
submission told about. So a refusal or a silence keeps it waiting, and two changes sent together are one message.

**Bing.** Only offer and pricing pages, because Bing sets a quota. The quota is read just before sending, at most 500 addresses
go at once, and the rest waits. Nothing is sent while Bing has the website under another address than the one it answers at: the
screen says so, and Bing cannot be switched on then.

**IndexNow.** Every studied page that changed, and every address that is new in the sitemap. The sitemap is read once a day: the
first one that robots.txt names, and up to five files of an index. The first reading marks nothing as new, and a reading in which
a file did not open is left out. When there is more than that, the screen says that only a part was read. At most 50,000 addresses
of a site are kept, and one that left a sitemap read whole is forgotten. "Submit all pages of the sitemap" sends each of them
once, at most once in 24 hours, and not while IndexNow is stopped or asked for a pause. A message holds at most 10,000
addresses of the one host.

**The key file.** It must open at the root of the host with the answer 200, without a redirect to another address, and hold the
key and nothing else. It is checked before switching on and again before every sending.

**The answer.** 200 is "accepted", 202 is "accepted, the key was still being checked". Bing accepts with an empty answer, and any
other one is not taken for that. Neither means that a page is in the index.
After 403, 422 or 400 IndexNow gets nothing more until somebody has the file checked again; after 429 Echolot waits an hour, and
other failures are tried again after six hours. When a message was sent and no usable answer came, nobody knows whether it was
taken: the screen says that, and the address is sent again. The answer to every try is kept with its status.

## Visits of bots, from the logs of the server

An answer under the borrowed name of a bot proves nothing; a log of the website's server does. A member gives the log as a file.
The browser reads it and sends only lines of bots; the server checks them again. A line of a person is never sent or stored.
The server or an app of the website can also report bots by itself, with a token that an admin made; the lines go through the same
rules, and those of people are dropped before they are sent. The card shows when the last signal and the last line of a bot came, and
for a server when its log was written last and how much of it waits, or "no data".

**Which lines.** Those whose user agent names one of the bots below, followed by a slash. Two bots also write their names in another
way, and it counts: `Bytespider;` and `DuckDuckBot-Https/`. The time is stored in UTC and the address without its query, except
`utm_source`, and without what follows a semicolon. Masked in it are e-mail addresses, UUIDs, signed tokens (JWT), hex codes of 32
or more signs, and parts of 20 or more signs that mix letters with digits and are not words joined by hyphens. The address of the bot is stored,
because it decides whether the visit was real; when nobody confirmed the visit, it is deleted 30 days after the log was
given, so that an old log can still be confirmed when the lists come. Lines that name
another host than the website's (with or without "www."), a time more than a day ahead, or a day older than 24 months are left out
and counted on the screen. So are lines without a user agent: no bot can be seen in them, so they make no day covered. A line that
names no website is counted as this one's, and the screen says how many there were. After 24 months a visit is deleted.

| Group | Bots |
|---|---|
| A person asked an assistant right now | ChatGPT-User, Claude-User, Perplexity-User, MistralAI-User, DuckAssistBot |
| Search engines behind the assistants | Googlebot, bingbot, OAI-SearchBot, Claude-SearchBot, PerplexityBot, Applebot, DuckDuckBot |
| Training of models | GPTBot, ClaudeBot, CCBot, meta-externalagent, Amazonbot, Bytespider |

**Real or false.** Owners of bots publish the addresses their bots come from. Echolot reads these lists once a day and keeps with
each verdict the time of the list it rests on.

- *Confirmed:* the address is on the list of the bot's owner. For Bing, whose list is old, also when the name of the address is
  under `search.msn.com` and leads back to it.
- *False name:* the address is not on a list read within the last 7 days, and the visit is at most 30 days old. For Bing this is
  never said.
- *Not confirmed:* everything else. No list is known for meta-externalagent, Amazonbot and Bytespider; an old visit may come
  from an address that has left the list since; and a log behind a proxy may hold the proxy's address. An address passed on by a
  proxy counts only when the connection came from a private address or from Cloudflare, and then the last one that is not a proxy.

Visits that are not confirmed are judged again when new lists come, as long as their address is kept. One older than 30 days can only
become confirmed, never a false name. Names of addresses for Bing are asked for a few at a time, those never asked first and each site
in its turn; one that did not confirm is asked again after a day and then ever more rarely.

Only confirmed visits count in the figures of pages; the other two stand apart. For a site and a day at most 200,000 confirmed visits
are kept, at most 20,000 that are not confirmed, and at most 20,000 confirmed ones whose address was only passed on by a proxy: with a
badly set proxy a stranger could write that address. The last kind includes every visit that an app in Next.js reports, because it sees
only what a proxy passed on. False names cannot fill the place of the others.

**What is counted.** The last 7 days that the logs reach, next to the 7 days before, each with the number of days the logs hold. The
last day may be incomplete, and the screen says so. A page is anything but scripts, pictures, sitemaps and other files. A page counts
as opened when the answer was 2xx or 304. Redirects (other 3xx) and errors (400 or above) stand apart, and so does 499, with which
nginx marks a visitor who hung up before the answer. A request without a known answer, as an app in Next.js reports it, counts only among all requests, and the screen says how many there are. The lists of
pages and bots, and requests for robots.txt, llms.txt and Markdown versions, cover 28 days; the last three count whatever the answer
was and change no score.

**Every figure is "at least".** A page that a CDN serves from its cache never reaches the server. Two equal requests from one address
within a second count once: that is also how the same line from two files, or from a file and a server, stays one visit. A day
without any line is "no data"; a day with lines and no bot is named as such, and neither is a zero. A sender that gave a sign of life
in at least 21 hours of a day covers that day also without a line; on a server the log must have been written within 24 hours.

**The test visit.** A member may ask ChatGPT to open the website to see that the logs come. The first confirmed visit of
ChatGPT-User made within 15 minutes is marked, also when it arrives or is confirmed later, and left out of the pages opened on a
question to an assistant.

## Positions in Google

**Phrases.** Echolot proposes phrases from the services and the city, the phrases collected for the questions, Search
Console and the provider's database of rankings; a person approves them on one screen. The first 100 are marked, and 200
can be followed. The name of the firm is left out, and phrases that differ only by Polish letters are one. The list approved
before point zero does not change after it. A phrase added later starts its own history, and so does every phrase when the
city changes.

**The reading.** Positions are read every day for 7 days from the first reading of the site and for 7 days after a change on
a studied page, otherwise on Monday and Thursday, in the site's time zone. A change found today brings the next reading forward to
tomorrow. Each phrase is one question to DataForSEO at each reading: Google on a phone, in the firm's city and
language, down to the 20th place. What counts is the best place of the website among the ordinary results, on a subdomain
too, and its page is kept. A firm that is only in the box with the map has no place among the results; the screen says that it
is in the box. The screen shows a range (1–3, 4–10, 11–20, or 21+ and not found) and the day of the last reading. An average
position is never counted.

**Turning it off.** An administrator can switch the automatic reading off for a website, on the page "Cost and rhythm". Nothing is then ordered
or paid for it by itself, and the screens say since when. A reading under way at that moment orders nothing more; what it had
ordered is still taken. The time without readings is a gap. Turned on again,
one reading follows.

**A gap is not a bad place.** "21+ or not found" is said only when the answer shows 20 places. When Google has fewer results than that and all of them were
read, the screen says how many places were looked through.
Google often gives fewer on its two pages: when both were read and the second held results, the screen says how far the
website was looked for ("not in the first 14 places") and no more. An answer that failed, was cut short or came from another
place is asked for once more in the same run, and is then a gap with its reason. A result that did not come before the day
ended is a gap as well. Another run of the same day does not ask for that phrase again.

**The value of a phrase.** Places move from day to day, so a phrase speaks after seven days that were read within 28
days: its value is the median of the seven newest readings, shown as a range with the first and the last day it rests on. At two
readings a week the seventh comes after three weeks. A reading that failed is left out. A website
that is in none of the 20 places stands behind all of them. With fewer readings the screen says how many there are, and gives
no value. When the results ended before the 20th place, a reading proves only that the website is not among the places that
were read: the range is then "11+ or not found".

**What it is compared with.** Point zero is the median of the last three to seven readings in the 28 days before it. Of an even number of
days the oldest is left out, and the screen says how many days were used, from which to which. A phrase with fewer than three such readings, for
example on a site that was added later, is held against its own first seven readings instead. A change found on the website
after the first of them ends the collecting, and the number of days says so; with fewer than three readings before the
change, the collecting starts again after it. A phrase added after point zero, or read in
another city since, has its own start and is not counted in the headline.

**When a change counts.** Each day with a reading has its value. The newest values have to agree on one other range: at
least three of them, with at least seven days from the first to the last, both counted. Values that are on one side
of the reference for as long but in more than one range read "lower (higher) than at point zero, still moving". Everything else is "no
lasting change". A phrase of the offer whose value was in the first ten for that long, and then out of it
for as long, is named on the page "Google".

**The headline** is a count: phrases of the point zero list in the first ten, now and at point zero, such as 12 of 35 and
8 of 35. Only phrases with both values are in it, and the others are named with the reason. The chart draws the same share for
each day with a reading, with the count behind it. A day on which no reading was due is left out. A reading that failed is a gap, and so is
a due day without one. The report of point zero shows the phrases by
range with the number of days they rest on.

**What stands on the page.** A phrase opens who is above, the page of the website that Google shows, whether there are results
with a map, and the days behind the median. The reading of a phrase does not wait for an AI Overview, so it can show that there is
one and never that there is none; that is said only from a reading of the audit that asked for it, with its date. Otherwise
the screen says "we do not know". When Google goes from one page of the website to another and back within two weeks, or shows
both in the same results on two days, the two are named as competing for the phrase. This is evidence for stage 2 and changes
no point.

**Questions and phrases.** A followed phrase without a question joins one that exists when the provider counts it together
with a phrase of that question, or when the two share at least three addresses in the first ten. Any other phrase stays
without a question until a person assigns it. A person's choice is not changed later. The map of questions shows the best range
of the phrases of each question.

**Two sources, side by side.** Impressions and clicks of a phrase come from Search Console, for 28 days and all places and
devices. They stand beside the place and are never made into one number with it. The average position that Search Console
gives is not shown.

**Google Maps.** A firm that customers look for in its city is read in Maps as well: the first 20 phrases of the offer, on the
same days, on a phone, seen from the point that DataForSEO keeps as the middle of the city. Maps depend on where a person stands, so a
customer in another district may see another order. Advertisements are not counted.

The listing is the firm's own when its identifier (`cid` or `place_id`) belongs to a listing with the address of the website,
when it leads to that website, or when it has the phone and the address from the facts about the firm. Phone or address alone is
not enough, and a name alone never is. A listing among the first 20 that has the firm's phone without its address, or only names
a domain of which the website is one folder, may or may not be the firm's: the day is then a gap, never "not on the map". The listings are looked for once a week. When there is no such listing and the phone or the
address is not known, nothing is read and the screen says so: "not on the map" would be a guess. A firm without a city has no Maps
anywhere, and its other figures lose nothing.

Ranges, gaps, the median of seven readings, point zero and a lasting change are the same as in the results. The headline of Maps
counts the first three, because that is how many firms Google shows above its results. A phrase that was not read in Maps before
point zero is held against its own first readings there. A map that was read whole past its tenth firm says how far the firm is
not ("not in the first 14 places"). A shorter one is a gap, unless the answer says that there are no more, and the screen counts
such days of the last 14 beside the phrase. A map that ended early or has no firm is not asked for a second time.

A position changes no point of the score.

**New topics.** Once point zero is done, a member can have the app look for what else people type in Google around the offer. The
first list starts with a button, because it is paid; from then on it comes back every month while the measurement repeats
itself. Phrases come from the queries of Search Console, the questions of customers in the bank, and from DataForSEO: ideas for the
services, phrases that hold their names, related searches, and phrases that competitors are found by. A phrase with an
e-mail address, a phone number or another trace of a person is never stored. A phrase that names a firm, or that the rules of the
question bank set aside, stays out of the list.

- **One group is one need.** A phrase joins a group when the provider counts it together with the group's main phrase, when
  both hold the same words, or when Google answers both with at least three of the same addresses in the first ten. The main
  phrase is the one searched for most. No language model takes part.
- **Demand** of a group is that of its main phrase: the median month of the last twelve, an estimate for the whole country. It is
  never a sum, because the provider counts close phrases together. A phrase without an estimate has "no data", never zero.
- **The place** comes from one reading of the first 20 results, for the place of the firm, at most 30 days old. A followed
  phrase shows the median of its own readings instead. A reading that was cut short counts as not read.
- **The decision** is computed. "Keep watching": the website is in the first three for every phrase of the group. "Improve the
  page": Google shows a page of the website for the group, Search Console ties one to it, or the audit found one that answers. "Write an article" or "Create an offer
  page": no page of the website is in the results of the main phrase, and a second source agrees; which of the two depends on whether
  people ask or look for a service. "Not enough data": nothing confirms yet that there is no page.
- A member takes the decision, and it becomes a task in the same queue as the findings of the audit, or skips the group with a
  reason. A skipped group does not come back with the next list. A choice changes no point of the score.
- A list reads at most 700 phrases and the results of 200 of them; the ones closest to the offer go first, and the page says
  when some were left. The repeat of point zero keeps searching the phrases of point zero, so that this list changes no comparison.

**Competitors.** Up to five firms that a member confirmed. The page counts four figures for each, and never sums them into one.

- **Above us in Google:** a followed phrase counts when the firm was higher than the website on at least 4 of the last 7 days that
  were read, of the last 28. A phrase with fewer days read has no value. Every website of the firm counts as that firm.
- **Then and now** hold only what both have: the same questions and assistants, the same phrases, the same listing. Domains that
  link are read up to a limit; above it the page says "at least" and counts no change.
- **What they changed** is computed from two stored readings of the same pages, 28 days apart or more: new and gone pages, titles,
  questions in headings, prices, terms, structured data, advertisements, posts of the listing, press, links and reviews. A page that could not
  be read, a robots.txt that keeps the app out and a sitemap that was cut give no change. No language model takes part.
- **What follows** is decided by rules. A page on a question that the website does not answer, or a price or term it does not
  say, becomes a reason of the task of that question; reviews that grow faster than ours one of the task of the listing. The task never holds
  words or addresses of a competitor. The rest is for information.
- **A proposal to change the list** needs a firm that stood above the website on more phrases than the last one on the list, in each of the
  last four weeks; or that more buying answers recommend than the last one, in two measurements at least four weeks apart.
- A round names at most three such changes as a possible reason of a result. It never says that one caused the other.

**Links from other websites.** A measurement counts domains with a followed link and a spam score up to 30, those first seen and
those lost in the month before it. It also gathers places: websites where the firm should be. Each reason comes from a stored reading:

- **AI answers rest on it:** answers to buying questions that searched, cite the website and do not name the firm, out of all
  such answers that could be read. Only rankings,
  directories, listings, review and price pages, guides and forums count.
- **It links to two or more competitors** and not to the firm, or wrote about two or more of them in the last 180 days.
- **It writes about the firm without a link**, or **it links to an address of the firm that answers 404 or 410**. The provider's
  database may be old, so these two count only once our own visit has seen them.
- A competitor, the website itself, a firm with a similar name, a search engine and an assistant are never a place. The list
  holds 20 open places, in this order: dead address, mention, answers, press, links to competitors.

Once a week the pages are opened again under the app's own name, by their robots.txt. Only that visit says "there is a link" or "the link is
gone". The page that had the link is remembered and stays watched when the reasons change; gone needs two visits to it without the link at
least 20 hours apart, or that page no longer exists. A page that could not be read changes nothing, and neither does an error of the firm's
own page: a dead address becomes a reason of the task to mend it. A paid link with neither `rel="sponsored"` nor `nofollow` becomes one task
for the website. Of each visit only what it saw is kept, never the page, because pages of strangers hold personal data.
Code writes the message to the owner from the reason and the profile; nobody's address is looked for and nothing is sent.

**The listing and its reviews.** For the same firms a member can have the public listing read, with at most 200 of its newest
reviews. The first reading starts with a button, because it is paid; from then on it repeats every seven days. Each reading asks
for the firm's listing, for the listings of up to three other firms that led Maps for the main phrase, and for the reviews.

- Who wrote a review is never stored. The name, the picture, the profile and the address of the review are removed from the
  provider's answer before it is kept. The writer's full name is taken out of the texts, and each part of it out of the
  firm's answer, which often greets by the first name.
- Only the phone, the address, the website and the services are compared with the register of facts, by the same rules as in the
  audit. The other fields are filled, empty or, when the answer does not have the field at all, "no data".
- The rating and the number of reviews stand beside the median of similar firms from the newest measurement. The share of
  answered reviews counts the newest reviews that were read, and stands beside the reading before.
- A review leaves the count, and its words are deleted, when a whole answer no longer has it. An answer that could not be read
  in full removes nothing. A review older than the newest reading reached is not counted: nobody knows whether it was answered.
- A language model names what a review speaks of and quotes it. Code drops a quote that is not in the review word for word, and
  counts. A topic of three reviews or more becomes a question of the bank, which a member sorts before it is measured.
- A model drafts a reply to at most 20 reviews in one reading, only to those in Polish and English. Code shows a general text
  instead when the draft holds a number, a link, a contact, an offer, a word about treatment, something the review tells about a
  person, or five words in a row of the review. No rule finds everything, so a person reads each reply, and pastes it by hand.
- Reviews without an answer are one task. It does not change the score, and it leaves when a reading shows them answered or
  when the newest reading is older than 35 days.

## Articles

An article starts from one question. Its material is what the brief of that question has: confirmed facts that nothing speaks
against, the firm's answers, and sentences of outside pages that the app found there itself. The language model writes a plan, the
text and its title from that material alone, and reads the finished text once more, sentence by sentence.

Code decides what stands in the way of an approval, each time anew:

- every number in the title, the description and the text has to be in a fact, an answer, the question or a source that was found,
- every link has to lead to a known page of the website or to a named source; an address in plain words has to be made a link,
  and an e-mail address has to stand in a fact or an answer,
- a sentence that the reading marked needs a correction, or a person who vouches for it by name,
- the reading has to be of this very text and of what is known now: another fact, answer or source asks for a new one,
- a source has to be seen within the last seven days.

The text is taken as published when at least 60% of its sentences of five words or more stand on a page of the website. The rest
is listed as different. A corrected article counts as published again only once every new sentence stands there and none of the
removed ones does. The description for search results is not compared: many websites do not show it.

The verdict comes after 28 and after 90 days. It uses only what was read since the publication and lately: an inspection of Google,
clicks and visits of the last week, a measurement of the AI answers of the last 45 days. Clicks and visits are of at most 28 days,
and the screen says of how many.

| Verdict | When |
|---|---|
| works | an AI answer cites it, it has a click or a visit from an assistant, or one of its phrases is in the first ten |
| correct it | its text is gone from its address, or Google does not have it in its index; after 90 days also when at least one of these sources was read and none shows any use |
| join it | Google shows the article for none of its phrases, and another page of the website on most of the last seven days read |
| too early | after 28 days, when nothing speaks for or against it |
| no data | none of these sources was read |

It says what happened after the article, not that the article caused it.

## Repeating the measurement

The whole measurement can repeat itself. This is off until an admin switches it on for a site on the page "Cost and
rhythm", where the dialog first shows the date of the first one and what it will cost, about.

- A repeated measurement asks the newest approved questions, reads the website, the search results and the answers, and gets
  a score. The questions that look for a firm are asked three times, the others once.
- Once it has ended, the queue of tasks follows it. A task marked done comes back when the problem is still there, and one
  that is no longer seen leaves. While a measurement runs, or when it failed, the last finished result stays on the screen.
- It comes 14 days after the newest planned change of the website or the newest task marked done, and 30 days after the
  previous measurement at the latest, at six in the morning in the site's time zone. A round that waits for its result adds
  its own day, see [Rounds](#rounds). It never starts on the day of switching
  it on. A change that nobody marked as planned does not move it.
- One that failed is not repeated at once: the next one keeps to the same days. A member can start the newest one again
  while repeating is on and the paid readings are not off.
- Switching it off removes the planned one. While the paid readings of a site are off, it waits.

## Comparing two measurements

- Only what both measurements have is compared: the same question, in the same basket, on the same platform, asked from the
  same place in the same language, answered and read both times. The screen says how many of how many pairs that is.
- The noise is the spread between the three repetitions at point zero, counted over the same pairs. A difference that is not
  larger reads "No change, within the noise" and has no arrow and no colour. When the noise is not known, or the answers are
  too few, both numbers are shown without a word.
- Point zero asks about the firm three times and a repeated measurement once. Figures that add up all kinds of questions, such as
  the own website as a source, are counted from the same repetitions on both sides, and so is their noise.
- Answers read by different models or with different instructions are not compared. The comparison comes back once point zero is
  read again the new way.
- "Better" and "Worse" stand with both numbers, against point zero and against the previous measurement, and are equally
  large. The likely reason beside "Worse" is, in this order, another model that answers, or changes on the website since; when neither is
  stored, the screen says that the reason is not known. It is likely, not proven.
- A movement is named at its level: the website is a source, the firm is mentioned, recommended, or comes first.
- Points of the score move by fixed rules, so any difference is a change. Points counted by other rules are not compared.
  The score and the stages that rest on answers are not compared either when other questions were asked or another model read,
  and the screen says so.
- Positions in Google and Maps keep [their own rule](#positions-in-google). Enquiries are shown month beside month, without a word.

**The funnel of the overview.** Four counts of the same answers, each a part of the one before: the buying answers that count, those
that name the firm, those that recommend it and those that put it first. It is not drawn when the counts rest on different answers, or
when a step is none and only one question or one assistant answered; without enough answers for a place it ends at the recommendation.
The colours, from blue to green, show the order of the steps and no verdict. A step at which less than half of the one before is left
has a red mark, and the sentence under the funnel names the step that loses the most answers and how many. Under it stand the
questions at which fewer than half of the answers recommend the firm, five at most, with a red bar; the bar stays without a colour
when none does and only one assistant answered. For the same reason the large figure then says "too few answers" and not "0"; the
table of all numbers still counts it. No such mark or colour changes the score, a task or an alert.

A repeated measurement has its own report with a column against point zero, the presence of each source, and the mentions of
the firm then and now. The line over time shows point zero, the band of the noise, the rounds, the changes on the
website and another model that answers, with the same numbers in a table. A measurement that shares only a part of the pairs has
its place on the line only when these pairs were like the whole at point zero; otherwise its numbers stand in the table alone.

## Rounds

A round is at most three tasks, a date and a result.

- The first round opens by itself after point zero has a score and tasks. Its tasks stay the same until it ends; new
  matters wait in the queue. Before a task is done, it names the figure it should move, today's value and when that is checked.
- When each task is done, dismissed or gone, the round waits until 14 days after the last one was done. The screen shows what is
  seen meanwhile: the changes still on the website, and whether Google, Bing, bots or answers came back to the changed pages. A
  source that is not connected is "not known", and so are citations until an assistant was asked again. When every task was dismissed there is nothing to judge, and the next round can start at once.
- The result needs a measurement on or after that day. While repeating is off, the round has no date and the screen says so.
- When nobody was seen reading a changed page by then, it is too early, and one more measurement comes 28 days after the last
  change. After that the task "cannot be judged".

| Verdict | When |
|---|---|
| Helped | the figure of the task got better beyond the noise, an answer that got better cites the changed page (for a change of the whole website, any page of it), no other task done meanwhile should move the same figure, the same models answered and nothing else changed on the website, planned or not |
| No change | the difference is within the noise |
| Worse | the figure got worse beyond the noise |
| Too early | nobody was seen reading the changed page, before day 28 |
| Cannot be judged | anything else, with the reason: still there, no sign of reading, no comparison, no data, no citation, other changes, or a change outside the website |

Verdicts are counted when they are shown, so a correction by a person changes them. The next round opens when a person
presses "Start round 2"; not pressing it is fine, and measuring goes on.

**Levels and milestones.** A stage with all three points is a level that is won. A lost one says when and why, an open one what it
lacks. Milestones, such as the first citation of the website, are named once with the date and a link to the proof; what was
true at point zero already reads "so from the start".

## Watching the website

This starts by itself once audit zero has ended.

**Changes.** Every day at six in the morning in the site's time zone the studied pages, robots.txt and the sitemap are read
and compared with the reading before; opening the site in the app does the same. A different title, description, canonical
address, amount, type of structured data, robots.txt or sitemap is a change with the text before and after. The first
reading of a thing records nothing. robots.txt and the sitemap are read at most once a day.

- A date that moved while the text stayed the same is recorded with its own sentence. It raises no alert, is not told to
  search engines and brings no daily readings of positions.
- A changed page is read once more: whether it opens for browsers and bots, may be indexed, has sound structured data, agrees
  with the facts and is in the sitemap. The list says "Change checked", or what is wrong. A price that left the page and
  still stands on another studied page is named with that page. Something wrong is said only when a second reading, at least
  four minutes later, finds it too; until then the change is "Not checked yet".

**Whether it answers.** The home page is opened every 5 minutes, as a browser and as a bot whose name ends with
`EcholotMonitor`; these visits are left out of the figures from the server's logs. An error or a timeout is a
failed visit. Two in a row are an outage, one answer ends it, and a single failure is only said on the page. A refusal, or a
page that asks to prove one is no robot, is a failed visit for the bot. For the browser it proves nothing about other
visitors, so the page says that the reader is not let in and no alert is raised. While the measurement repeats itself, one
paid visit from another place is made in an outage, at most once a day. If the website opens there, no alert is raised;
without that visit the alert says that the outage was seen from one place. An outage that has ended stays on the page. When
nobody has looked for 15 minutes, the page says that and an earlier outage is no alert.

**Alerts** are counted anew from what is stored, so one disappears once its reason is gone:

| Alert | When |
|---|---|
| A change on the website | nobody has said whether it was planned, for 30 days at most |
| The website does not answer | an outage of the visits as a browser |
| The website turns bots away | an outage of the visits as a bot, or two refusals (401, 403, 407, 429 or 451) of confirmed bots on known pages within 24 hours |
| Bots get errors | two other errors for confirmed bots on known pages within 24 hours, such as a page that is gone |
| Not in Google's index | the two newest inspections did not find an offer page |
| No bot has come for 7 days | the logs hold every one of those days and no confirmed bot, nor one that could not be confirmed |
| The firm appears less often in the answers | its presence in buying or brand answers is lower than at point zero by the threshold of the site (20 percentage points unless an admin changes it on "Cost and rhythm") and by more than the noise |
| An assistant states a new wrong fact | the newest measurement has a wrong statement about the firm that point zero, or the measurement before it, did not have |

An alert about the answers names the day of its measurement. A newer one that nobody read, or that cannot be compared, takes it
back as little as one in which the question with the wrong fact was not answered.

They are shown in the app only. The overview lists what is new since the member's last visit; coming back within an hour is
the same visit.

## What the result does not say

A score compares a site with itself over time, not with other sites. A change in answers after a change on the site is
evidence, not proof, unless the answer cites the changed page. Nobody can promise a place in an AI answer or the date
it appears, and Echolot does not.

Test names in the code start with identifiers in square brackets, such as `[W5.3]`. They refer to the team's internal
checklist of the method.
