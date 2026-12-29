/**
 * Every figure on a screen has an entry here, and its name and meaning in the messages under `metrics.<key>`. A test
 * keeps the two lists equal.
 * `source`: where it is counted from. `rhythm`: how often it can be new. `minimum`: what it needs before it says anything.
 */
type Metric = { unit: "usd" | "count" | "stars" | "share" | "points" | "kilobytes" | "place"; source: "provider" | "website" | "google" | "people" | "answers" | "database" | "stages" | "search_console" | "bing" | "analytics" | "customers" | "logs"; rhythm: "call" | "day" | "week" | "month" | "reading" | "cycle" | "change" | "import"; minimum?: number };
export const METRICS = {
  // The traffic of the site's own pages in 28 days, read from the owner's Search Console and Analytics.
  google_impressions: { unit: "count", source: "search_console", rhythm: "day" },
  google_clicks: { unit: "count", source: "search_console", rhythm: "day" },
  google_ai_impressions: { unit: "count", source: "search_console", rhythm: "day" },
  price_impressions: { unit: "count", source: "search_console", rhythm: "day" },
  brand_impressions: { unit: "count", source: "search_console", rhythm: "day" },
  /** Studied pages that the last inspection of Google found in its index. Bing is left out: it does not say this of a page. */
  pages_indexed: { unit: "count", source: "search_console", rhythm: "day" },
  // Four whole weeks of Bing Webmaster Tools, at least: only the top queries of a week are given. Never added to Google.
  bing_impressions: { unit: "count", source: "bing", rhythm: "week" },
  bing_clicks: { unit: "count", source: "bing", rhythm: "week" },
  bing_price_impressions: { unit: "count", source: "bing", rhythm: "week" },
  /** From the files of the AI Performance report: citations in the last 28 days given, and pages in the newest file of pages. */
  copilot_citations: { unit: "count", source: "bing", rhythm: "import" },
  copilot_cited_pages: { unit: "count", source: "bing", rhythm: "import" },
  /** Visits of its robot in 28 days, and how many pages Bing counts in its index: a figure of the whole website, not of a page. */
  bing_crawled: { unit: "count", source: "bing", rhythm: "day" },
  bing_known: { unit: "count", source: "bing", rhythm: "day" },
  /** Addresses in one sitemap submitted there, and how many addresses Bing still takes from us today and this month. */
  bing_sitemap_addresses: { unit: "count", source: "bing", rhythm: "day" },
  bing_submission_quota: { unit: "count", source: "bing", rhythm: "day" },
  /** Changed or new addresses that a search engine has not taken yet. */
  addresses_waiting: { unit: "count", source: "website", rhythm: "change" },
  /** Of the last seven days that the logs of the website's server reach. A cache in front of it hides visits: each is "at least". */
  bot_live_visits: { unit: "count", source: "logs", rhythm: "import" },
  bot_search_visits: { unit: "count", source: "logs", rhythm: "import" },
  bot_training_visits: { unit: "count", source: "logs", rhythm: "import" },
  /** Of the requests of confirmed bots for pages: those answered with 400 or above, those sent to another address, and those the bot left before an answer. */
  bot_errors: { unit: "count", source: "logs", rhythm: "import" },
  bot_redirects: { unit: "count", source: "logs", rhythm: "import" },
  bot_hung_up: { unit: "count", source: "logs", rhythm: "import" },
  bot_unconfirmed: { unit: "count", source: "logs", rhythm: "import" },
  bot_spoofed: { unit: "count", source: "logs", rhythm: "import" },
  /** Of 28 days of the logs: pages that confirmed bots opened, all their requests, those for files meant for robots, and those answered from a cache. */
  bot_pages: { unit: "count", source: "logs", rhythm: "import" },
  bot_requests: { unit: "count", source: "logs", rhythm: "import" },
  bot_robots: { unit: "count", source: "logs", rhythm: "import" },
  bot_llms: { unit: "count", source: "logs", rhythm: "import" },
  bot_markdown: { unit: "count", source: "logs", rhythm: "import" },
  bot_cached: { unit: "count", source: "logs", rhythm: "import" },
  sessions: { unit: "count", source: "analytics", rhythm: "day" },
  ai_sessions: { unit: "count", source: "analytics", rhythm: "day" },
  direct_sessions: { unit: "count", source: "analytics", rhythm: "day" },
  enquiries: { unit: "count", source: "analytics", rhythm: "day" },
  /** Customers of a month who named an AI assistant, typed in by a person. */
  enquiries_named: { unit: "count", source: "customers", rhythm: "month" },
  /** What is left on the account, as the provider said it last. */
  provider_balance: { unit: "usd", source: "provider", rhythm: "call" },
  /** Sum of what the provider charged for each call. */
  provider_cost: { unit: "usd", source: "provider", rhythm: "call" },
  /** The same for one run. */
  provider_run_cost: { unit: "usd", source: "provider", rhythm: "call" },
  /** Tokens of the requests to a language model: what it read, what it wrote, and the part of the first that came from the provider's cache. */
  model_tokens_in: { unit: "count", source: "provider", rhythm: "call" },
  model_tokens_out: { unit: "count", source: "provider", rhythm: "call" },
  model_tokens_cached: { unit: "count", source: "provider", rhythm: "call" },
  /** What a language model will cost for one run: tokens of earlier requests at the prices of today, without the cache. */
  reading_estimate: { unit: "usd", source: "provider", rhythm: "reading" },
  /** What a key may still spend before the limit set on it; not the balance of the account. */
  key_limit_left: { unit: "usd", source: "provider", rhythm: "call" },
  /** Price of a million tokens that a model reads, and of a million that it writes, at its dearest provider that keeps nothing. */
  model_price_in: { unit: "usd", source: "provider", rhythm: "day" },
  model_price_out: { unit: "usd", source: "provider", rhythm: "day" },
  /** Calls that were made, with an answer or without. */
  provider_calls: { unit: "count", source: "provider", rhythm: "call" },
  /** Pages of the site that were read, of those that were to be read. */
  pages_read: { unit: "count", source: "website", rhythm: "reading" },
  /** Of one page: what a bot without JavaScript sees and what a browser sees, and how large its HTML is. */
  page_words: { unit: "count", source: "website", rhythm: "cycle" },
  page_size: { unit: "kilobytes", source: "website", rhythm: "cycle" },
  home_words: { unit: "count", source: "website", rhythm: "reading" },
  facts: { unit: "count", source: "website", rhythm: "reading" },
  /** Of all facts: those that a person confirmed. */
  facts_confirmed: { unit: "share", source: "website", rhythm: "change" },
  contradictions: { unit: "count", source: "website", rhythm: "reading" },
  /** Of a competitor: searches with it among the first ten, of those that answered; the same for the maps. */
  firm_searches: { unit: "count", source: "google", rhythm: "reading" },
  firm_maps: { unit: "count", source: "google", rhythm: "reading" },
  firm_phrases: { unit: "count", source: "google", rhythm: "reading" },
  listing_rating: { unit: "stars", source: "google", rhythm: "month" },
  /** Of a question set: questions of one basket. */
  set_questions: { unit: "count", source: "people", rhythm: "change" },
  /** Different questions of customers that are known. */
  bank_questions: { unit: "count", source: "people", rhythm: "change" },
  /** Median of the last 12 months, for the whole country, as Google Ads counts searches. */
  phrase_demand: { unit: "count", source: "google", rhythm: "month", minimum: 6 },
  /** What advertisers pay for a click on the phrase, as Google Ads gives it. */
  phrase_cpc: { unit: "usd", source: "google", rhythm: "month" },
  /** From 0 to 100, how strong the pages of the first ten are: an estimate of the provider. */
  phrase_difficulty: { unit: "points", source: "database", rhythm: "month" },
  /** Of the usable answers to buying questions: those that recommend a competitor. */
  rival_recommended: { unit: "share", source: "answers", rhythm: "cycle" },
  /** Of the followed phrases with a value: those where a competitor usually stands above the website. */
  rival_above: { unit: "share", source: "google", rhythm: "week" },
  /** Domains with a clean link to a competitor, at most the first 1,000. */
  rival_domains: { unit: "count", source: "database", rhythm: "month" },
  /** Of those, the ones that were not there at the comparison before. */
  rival_new_domains: { unit: "count", source: "database", rhythm: "month" },
  /** Advertisements of a competitor that Google showed in the last 30 days. */
  rival_ads: { unit: "count", source: "google", rhythm: "month" },
  /** An estimate of the provider, made of questions in Google; nobody measured it in the assistants. */
  ai_demand: { unit: "count", source: "google", rhythm: "month" },
  /** Of a run and a platform: questions with a usable answer, or with the record that there is none, of those it was to ask. */
  answers_collected: { unit: "count", source: "answers", rhythm: "cycle" },
  /** Of the usable answers of a run: those that one version of the reading has read. */
  answers_read: { unit: "count", source: "answers", rhythm: "cycle" },
  /** Of the phrases chosen to be read: those with the firm among the first five results or on the map. Below eight there is no verdict. */
  phrases_high: { unit: "share", source: "google", rhythm: "cycle", minimum: 8 },
  /** Of the newest reviews that were read, at most 200. */
  reviews_answered: { unit: "share", source: "google", rhythm: "week" },
  /** Next to the median of at least five other listings of the category in the city. */
  listing_reviews: { unit: "count", source: "google", rhythm: "cycle", minimum: 5 },
  /** Phrases with the website in the first ten, as the provider estimates once a week. Never added to our own readings. */
  phrases_estimated: { unit: "count", source: "database", rhythm: "cycle" },
  /** Domains with a link that passes its weight on and does not look like spam. */
  linking_domains: { unit: "count", source: "database", rhythm: "cycle" },
  /** Of those, the ones first seen in the month before the measurement, and those that were lost in it. */
  links_gained: { unit: "count", source: "database", rhythm: "month" },
  links_lost: { unit: "count", source: "database", rhythm: "month" },
  /** Of the articles judged after 90 days with data: those with a citation, a click, a visit or a place in the first ten. */
  articles_working: { unit: "share", source: "database", rhythm: "month" },
  /** Pages with the firm's name in the provider's database of texts. */
  brand_mentions: { unit: "count", source: "database", rhythm: "cycle" },
  /** Of the 24 points of a page's card; criteria that nobody could judge are named beside it. */
  card_points: { unit: "points", source: "website", rhythm: "cycle" },
  /** Of 100, as Lighthouse gives them on a phone; the middle of all measurements of one run. */
  page_performance: { unit: "points", source: "website", rhythm: "cycle" },
  page_accessibility: { unit: "points", source: "website", rhythm: "cycle" },
  /** Addresses of the website that its own links lead to and that do not answer. */
  broken_links: { unit: "count", source: "website", rhythm: "month" },
  /** Pages of the sitemap that no page links to. */
  orphan_pages: { unit: "count", source: "website", rhythm: "month" },
  /** Titles that more than one page has. */
  repeated_titles: { unit: "count", source: "website", rhythm: "month" },
  /** Of the questions held against the pages: those that a page answers with a fact. */
  questions_answered: { unit: "share", source: "website", rhythm: "cycle" },
  /** The points of the five stages with their weights, from 0 to 100. None while a stage has no points. */
  site_score: { unit: "points", source: "stages", rhythm: "cycle" },
  /** Tasks closed as done; dismissed and gone ones are not among them. */
  tasks_done: { unit: "count", source: "stages", rhythm: "change" },
  /** Of now and of later. */
  tasks_open: { unit: "count", source: "stages", rhythm: "change" },
  tasks_held: { unit: "count", source: "stages", rhythm: "change" },
  /** Changes of a round with that verdict; what cannot be judged is in none of them and is named beside them. */
  round_helped: { unit: "count", source: "answers", rhythm: "cycle" },
  round_same: { unit: "count", source: "answers", rhythm: "cycle" },
  round_worse: { unit: "count", source: "answers", rhythm: "cycle" },
  // Shares of the answers of one run. Each stands with its count and what it is counted from, for searched answers and for memory apart.
  // `minimum`: answers to the same question from which a figure about buying questions speaks.
  brand_presence: { unit: "share", source: "answers", rhythm: "cycle" },
  buying_presence: { unit: "share", source: "answers", rhythm: "cycle", minimum: 3 },
  answers_recommended: { unit: "share", source: "answers", rhythm: "cycle", minimum: 3 },
  answers_first: { unit: "share", source: "answers", rhythm: "cycle", minimum: 3 },
  /** Answers that recommend the firm next to those that recommend each competitor. */
  share_of_voice: { unit: "share", source: "answers", rhythm: "cycle", minimum: 3 },
  own_cited: { unit: "share", source: "answers", rhythm: "cycle" },
  /** Of statements, not of answers. */
  facts_correct: { unit: "share", source: "answers", rhythm: "cycle" },
  /** Of different statements: one that many answers repeat counts once. */
  claims_correct: { unit: "share", source: "answers", rhythm: "cycle" },
  titles_fresh: { unit: "share", source: "answers", rhythm: "cycle" },
  /** Of models that were asked without a search. */
  models_remember: { unit: "share", source: "answers", rhythm: "cycle" },
  /** Of one question: answers that name the firm or cite its website, of those where it is known who is meant. */
  question_ours: { unit: "share", source: "answers", rhythm: "cycle" },
  /** Of one question: answers that cite each other website. */
  others_cited: { unit: "share", source: "answers", rhythm: "cycle" },
  /** Of one page: answers with a web search that name it as a source or link to it, and those that only found it. */
  page_cited: { unit: "share", source: "answers", rhythm: "cycle" },
  page_found: { unit: "count", source: "answers", rhythm: "cycle" },
  /** Of one page: phrases that were read and show it among the results. */
  page_in_google: { unit: "share", source: "google", rhythm: "cycle" },
  /** Of the phrases that are followed: those read today. */
  phrases_read: { unit: "share", source: "google", rhythm: "day" },
  /** Of one phrase, among the ordinary results on a phone, down to the 20th: the median of seven readings, as a range. It is never made into an average. */
  phrase_position: { unit: "place", source: "google", rhythm: "day", minimum: 7 },
  /** Of the phrases of the list of point zero: those with that median among the first ten. */
  phrases_first_ten: { unit: "share", source: "google", rhythm: "day", minimum: 7 },
  /** Of the same phrases: those lastingly higher or lower than their reference. No data without one. */
  phrases_lasting_up: { unit: "count", source: "google", rhythm: "day", minimum: 7 },
  phrases_lasting_down: { unit: "count", source: "google", rhythm: "day", minimum: 7 },
  /** The same phrases by range, as point zero found them. */
  phrases_by_range: { unit: "share", source: "google", rhythm: "cycle", minimum: 3 },
  // The same in Google Maps, for a firm that serves a place, seen from the middle of its city.
  maps_read: { unit: "share", source: "google", rhythm: "day" },
  maps_position: { unit: "place", source: "google", rhythm: "day", minimum: 7 },
  /** Of the phrases of the list of point zero: those with that median among the first three. */
  maps_first_three: { unit: "share", source: "google", rhythm: "day", minimum: 7 },
  maps_by_range: { unit: "share", source: "google", rhythm: "cycle", minimum: 3 },
  /** Of the phrases of one topic: the best range, and those in the first ten. */
  topic_in_google: { unit: "share", source: "google", rhythm: "day", minimum: 7 },
  /** Of one phrase in 28 days. They stand beside its place and are never made into one figure with it. */
  phrase_impressions: { unit: "count", source: "search_console", rhythm: "day" },
  phrase_clicks: { unit: "count", source: "search_console", rhythm: "day" },
  answers_vacant: { unit: "share", source: "answers", rhythm: "cycle", minimum: 3 },
  /** Highest minus lowest share among the repetitions of point zero. */
  answers_noise: { unit: "points", source: "answers", rhythm: "cycle", minimum: 3 },
  /** Answers to buying questions that name a domain as their source. */
  domain_answers: { unit: "count", source: "answers", rhythm: "cycle" },
  /** Of the answers above: those that name the firm. */
  domain_named: { unit: "count", source: "answers", rhythm: "cycle" },
  /** Answers whose assistant found one of our pages and did not use it. */
  own_found: { unit: "count", source: "answers", rhythm: "cycle" },
  /** Answers in the provider's database that hold the words. Never added to our own measurement. */
  database_mentions: { unit: "count", source: "database", rhythm: "month" },
} as const satisfies Record<string, Metric>;

/** An amount as its provider charges it: a single call may cost a fraction of a cent. */
export const usd = { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 4 } as const;
/** An amount in words. What is too small for four digits is not shown as nothing. */
export const money = (format: { number: (value: number, options: typeof usd) => string }, amount: number) => (amount > 0 && amount < 0.0001 ? `< ${format.number(0.0001, usd)}` : format.number(amount, usd));
/** Models to choose from, each with its prices for a million tokens in and out. */
export const modelOptions = (format: { number: (value: number, options: Partial<typeof usd>) => string }, models: { id: string; name: string; priceIn: number; priceOut: number }[]) =>
  models.map(({ id, name, priceIn, priceOut }) => ({ value: id, label: name, hint: `${format.number(priceIn, { minimumFractionDigits: 2, maximumFractionDigits: 4 })} / ${format.number(priceOut, usd)}` }));
