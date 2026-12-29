import type { GuideKey, GuideText } from "./types";

const COPY_ACCOUNT = { do: "Skopiuj adres konta, któremu dasz dostęp." };
const NO_LOGS = "Bez logów nie wiemy, które boty odwiedzają stronę.";

export const TEXT: Record<GuideKey, GuideText> = {
  search_console: {
    title: "Połącz Search Console",
    gain: "Zobaczysz, czego szukają ludzie, którym Google pokazuje Twoją stronę.",
    missing: "Bez Search Console nie wiemy, ile osób kliknęło.",
    blocked: ["Tylko właściciel usługi widzi „Użytkownicy i uprawnienia”.", "W Search Console wybrana jest inna strona.", "Google nie znajduje adresu konta. Spróbuj jutro."],
    steps: [
      COPY_ACCOUNT,
      { do: "Otwórz listę użytkowników swojej strony i dodaj nowego.", see: "Najpierw sprawdź u góry, czy to właściwa strona." },
      { do: "Wklej adres, wybierz ten poziom dostępu i zatwierdź." },
      { do: "Gdy znajdziemy usługę, wybierz ją i naciśnij „Połącz”." },
    ],
  },
  analytics: {
    title: "Połącz Google Analytics",
    gain: "Zobaczysz, ile osób przychodzi od asystentów AI i co robią na stronie.",
    missing: "Bez Analytics nie wiemy, ile wejść dają asystenci AI.",
    blocked: ["Użytkowników dodaje tylko osoba z rolą „Administrator”.", "Otwarte jest inne konto albo inna usługa.", "Google nie znajduje adresu konta. Spróbuj jutro."],
    steps: [
      COPY_ACCOUNT,
      { do: "Otwórz Analytics i wejdź w zarządzanie dostępem do usługi.", see: "Administracja (Admin), potem „Zarządzanie dostępem do usługi” (Property access management)." },
      { do: "Naciśnij „+” i wybierz dodawanie użytkowników." },
      { do: "Wklej adres, wybierz tę rolę i naciśnij „Dodaj” (Add)." },
      { do: "Wybierz usługę i naciśnij „Połącz”.", see: "Nie ma jej na liście? Wpisz numer z „Administracja”, „Szczegóły usługi”." },
    ],
  },
  bing: {
    title: "Połącz Bing",
    gain: "Zobaczysz, czego ludzie szukają w Bing i czy zna on Twoje podstrony.",
    missing: "Bez Bing nie wiemy, czy zna on Twoje podstrony.",
    blocked: ["Strony nie ma na tym koncie albo nie jest zweryfikowana.", "Zalogowane jest inne konto Microsoft, Google lub Facebook.", "Konto ma już klucz. Może mieć tylko jeden."],
    steps: [
      { do: "Otwórz Bing Webmaster Tools i zaloguj się.", see: "Nie ma tam Twojej strony? Zaimportuj ją z Google Search Console (Import)." },
      { do: "Otwórz ustawienia w prawym górnym rogu, potem dostęp do API.", see: "Po angielsku: „Settings” i „API Access”." },
      { do: "Wygeneruj klucz API i skopiuj go.", see: "Po angielsku „Generate API Key”. Za pierwszym razem najpierw zaakceptuj warunki." },
      { do: "Wklej klucz i naciśnij „Sprawdź i połącz”." },
    ],
  },
  logs_server: {
    title: "Logi ze strony na serwerze",
    gain: "Zobaczysz, które boty naprawdę pobierają Twoje podstrony.",
    missing: NO_LOGS,
    blocked: ["Nie masz dostępu do serwera. Wyślij to programiście.", "Token tworzy tylko administrator Echolota.", "Na serwerze nie można uruchomić skryptu. Wczytaj pliki logów ręcznie."],
    steps: [
      { do: "Przygotuj dostęp do serwera (SSH) albo do kodu strony.", see: "Wystarczy jedno z dwóch." },
      { do: "Strona stoi za Cloudflare lub innym pośrednikiem? Sprawdź, czy log zapisuje prawdziwy adres odwiedzającego.", see: "Bez pośrednika idź dalej." },
      { do: "Wybierz, gdzie działa strona, i naciśnij „Utwórz token”. Skopiuj token i kod, potem uruchom je u siebie.", see: "Token widać tylko raz." },
    ],
  },
  logs_wordpress: {
    title: "Wtyczka WordPress do logów botów",
    gain: "Zobaczysz, które boty otwierają Twoją stronę.",
    missing: NO_LOGS,
    blocked: ["Nie możesz instalować wtyczek. Pobierz wtyczkę i poproś o to osobę, która opiekuje się stroną.", "Strona korzysta z pamięci podręcznej hostingu. Liczby są wtedy dolną granicą; pełne da log dostępu dodany w Połączeniach zamiast wtyczki."],
    steps: [
      { do: "Zaloguj się do WordPressa jako administrator i otwórz „Wtyczki”." },
      { do: "Wróć tutaj i naciśnij „Pobierz wtyczkę”. W WordPressie wybierz „Dodaj wtyczkę”, „Wyślij wtyczkę na serwer”, wskaż pobrany plik i włącz wtyczkę.", see: "Ustawienia, Echolot: „Działa”." },
    ],
  },
  cloudflare: {
    title: "Wpuść boty AI przez Cloudflare",
    gain: "Asystenci AI będą mogli czytać Twoje podstrony.",
    missing: "Nie wiemy, czy Cloudflare nie blokuje botów AI.",
    blocked: ["Twoja rola w Cloudflare nie pozwala zmieniać ustawień.", "Cloudflare należy do hostingu lub agencji. Wyślij im wiadomość.", "Starszy panel nazywa to „Block AI bots”."],
    steps: [
      { do: "Otwórz ustawienia zabezpieczeń swojej domeny.", see: "Wybierz konto i domenę, jeśli panel o to poprosi. Panel nie ma polskiej wersji." },
      { do: "Zawęź listę do „Bot traffic” i otwórz te zasady." },
      { do: "Ustaw to dla „Search”, „Agent” i „Training”, potem naciśnij „Save”.", see: "O trenowaniu modeli decyduje wtedy robots.txt." },
      { do: "Po zapisaniu w Cloudflare naciśnij „Potwierdź”.", see: "Echolot nie widzi tego panelu." },
    ],
  },
  indexnow: {
    title: "Włącz IndexNow",
    gain: "Bing szybciej dowie się o zmienionych podstronach.",
    missing: "Bez IndexNow Bing sam szuka zmian na stronie.",
    blocked: ["Nie możesz wgrać pliku na stronę. Wyślij to programiście.", "Adres pliku przekierowuje albo wymaga logowania."],
    steps: [
      { do: "Sprawdź, czy nic innego nie zgłasza zmian do IndexNow.", see: "Zajrzyj do wtyczek SEO i do „Crawler Hints” w Cloudflare. Gdy coś już zgłasza, nie włączaj." },
      { do: "Utwórz klucz i wgraj plik do głównego folderu strony. Zaznacz pole i naciśnij „Sprawdź plik i włącz”." },
    ],
  },
  google_listing: {
    title: "Dodaj stronę do wizytówki Google",
    gain: "Poznamy Twoją wizytówkę i Twoje miejsce w Mapach Google.",
    missing: "Bez wizytówki nie znamy Twojego miejsca w Mapach.",
    blocked: ["To konto Google nie zarządza wizytówką.", "Wizytówka nie jest jeszcze zweryfikowana.", "Google sprawdza zmianę. To może potrwać."],
    steps: [
      { do: "Skopiuj adres swojej strony." },
      { do: "Otwórz profil swojej firmy i wejdź w edycję." },
      { do: "Wklej adres w polu „Witryna” (Website) i zapisz." },
      { do: "Zobacz ostatni odczyt z Map Google.", see: "Zmiana pojawi się dopiero po następnym odczycie." },
    ],
  },
  openrouter: {
    title: "Połącz OpenRouter",
    gain: "Echolot przeczyta strony i odpowiedzi, w granicach Twojego limitu.",
    missing: "Bez OpenRouter nie odczytamy odpowiedzi asystentów.",
    blocked: ["Na koncie nie ma środków. Doładuj je.", "Klucz widać tylko raz. Gdy zginie, utwórz nowy.", "Zalogowane jest inne konto OpenRouter."],
    steps: [
      { do: "Otwórz listę kluczy i utwórz nowy." },
      { do: "Nadaj kluczowi nazwę i wpisz limit w dolarach.", see: "Gdy limit ma się odnawiać co miesiąc, wybierz „Monthly”." },
      { do: "Naciśnij „Create” i od razu skopiuj klucz.", see: "Zobaczysz go tylko raz." },
      { do: "Wklej klucz i naciśnij „Sprawdź i zapisz”. Potem wybierz model." },
    ],
  },
  dataforseo: {
    title: "Połącz DataForSEO",
    gain: "Zmierzysz pozycje i odpowiedzi asystentów AI.",
    missing: "Bez DataForSEO niczego nie zmierzymy.",
    blocked: ["Hasło API widać tylko przez 24 godziny od rejestracji.", "To nie jest hasło, którym logujesz się na ich stronie.", "Saldo konta jest puste. Doładuj je."],
    steps: [
      { do: "Otwórz stronę „API Access” i skopiuj login API." },
      { do: "Skopiuj hasło API.", see: "Nie widać go? Ten przycisk wyśle je na Twój e-mail." },
      { do: "Wklej login i hasło, potem naciśnij „Sprawdź i zapisz”." },
    ],
  },
  google_client: {
    title: "Ustaw klienta OAuth Google",
    gain: "Połączysz Search Console i Analytics przyciskiem „Połącz z Google”.",
    missing: "Bez klucza Google nie odczytamy Search Console ani Analytics.",
    blocked: ["To konto Google nie ma praw do projektu w Google Cloud.", "Błąd „redirect_uri_mismatch” znaczy, że adres się różni. Zmiana działa po kilku minutach, czasem godzinach.", "Brak danych? Włącz w projekcie Search Console API i oba API Analytics."],
    steps: [
      { do: "Skopiuj adres przekierowania tej aplikacji." },
      { do: "Otwórz klienta typu „Web application” i dodaj adres w „Authorized redirect URIs”.", see: "Naciśnij „Add URI”, potem „Save”. Bez klienta zacznij od „Create client”." },
      { do: "W „Test users” dodaj konto, którym się połączysz.", see: "„Add users”, potem „Save”. W trybie testowym dostęp trwa 7 dni." },
      { do: "Wklej ID klienta i tajny klucz, naciśnij „Sprawdź i zapisz”. Potem „Połącz z Google” przy połączeniu strony.", see: "Nie widać klucza w Google? „Add Secret” tworzy nowy." },
    ],
  },
};
