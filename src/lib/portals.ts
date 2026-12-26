/** Places where firms are listed or sold, not firms that compete. The provider leaves out the biggest websites but does not say which. */
export const PORTALS = new Set(
  `facebook instagram youtube linkedin tiktok pinterest twitter x threads reddit wikipedia wikimedia quora medium google bing yahoo apple amazon ebay etsy aliexpress temu allegro allegrolokalnie olx ceneo empik
  oferteo fixly oferia useme freelancer upwork fiverr clutch goodfirms sortlist themanifest panoramafirm pkt aleo cylex firmy biznesfinder baza-firm zumi targeo gowork pracuj indeed glassdoor absolvent znanylekarz
  booksy tripadvisor booking trustpilot yelp opineo homebook muratorplus otomoto otodom gumtree sprzedajemy wykop onet wp interia gazeta gov github behance dribbble justdial yellowpages thumbtack houzz angi treatwell`.split(/\s+/),
);
const SUFFIX = /\.(?:co|com|net|org|gov|edu)?\.?[a-z]{2,}$/;
export const isPortal = (host: string) => PORTALS.has(host.replace(SUFFIX, "").split(".").at(-1)!) || /(?:^|\.)gov\.[a-z]{2}$/.test(host);
