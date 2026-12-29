# Echolot

[English](README.md) | Polski

Echolot to otwarta aplikacja na własny serwer. Pokazuje z dowodami, czy asystenci AI znajdują, czytają, rozumieją
i cytują Twoją stronę, oraz co zmienić w następnej kolejności.

Echosonda wysyła sygnał i z echa odczytuje głębokość. Echolot zadaje asystentom AI pytania, które naprawdę zadają
klienci, i sprawdza, czy Twoja strona wraca w odpowiedzi. Pierwszy pomiar to punkt zero, a każdy następny jest z nim
porównywany.

## Stan projektu

Wczesny etap prac. Aplikacja czyta stronę, prowadzi rejestr faktów o firmie, układa pytania klientów, zadaje je
asystentom AI, zachowuje każdą odpowiedź i pokazuje, kto jest polecany i które fakty się nie zgadzają. Sprawdza też, czy boty asystentów mogą przeczytać stronę, czy wyszukiwarki znają jej aktualną wersję, czy firmę widać tam, gdzie szukają klienci, i czy podstrony dają powód, żeby je cytować. Łączy też Search Console i Google Analytics strony, tylko do odczytu, i pozwala wybrać usługi albo wysłać właścicielowi strony jednorazowy link, i codziennie czyta ich dane: czego ludzie szukają, które podstrony Google ma w indeksie, ile wejść przychodzi od asystentów AI i ile z nich kończy się zapytaniem. Dla zatwierdzonych fraz raz dziennie sprawdza miejsce strony w Google. Na życzenie zbiera też to, czego jeszcze ludzie szukają wokół Twojej oferty, łączy frazy o tym samym znaczeniu i przy każdej grupie mówi, czy poprawić podstronę, napisać nową, czy tylko obserwować. Audyt zero, mierzony raz, kończy się wynikiem od 0 do 100, wskazaniem etapu, który zatrzymuje, najwyżej trzema rzeczami do zrobienia teraz i raportem do wydruku albo zapisania jako PDF. Potem aplikacja codziennie zagląda na stronę, co 5 minut sprawdza, czy odpowiada, zapisuje, co się zmieniło, i pokazuje alerty. Gdy administrator to włączy, cały pomiar powtarza się sam po planowanych zmianach i co miesiąc. Praca idzie rundami po najwyżej trzy zadania: aplikacja porównuje nowy pomiar z punktem zero, przy każdym zadaniu mówi, czy pomogło, nic nie zmieniło albo nie da się tego ocenić, i proponuje trzy następne. Różnicy w granicach zwykłego rozrzutu odpowiedzi nie nazywa zmianą. Do pytania, na które strona nie odpowiada, przygotowuje brief treści, tylko z potwierdzonych faktów. Zmiany są na [stronie wydań](https://github.com/OpenWave-AppWave/Echolot/releases). Ten plik opisuje tylko to, co już działa.

## Uruchomienie lokalne

Potrzebujesz Dockera, Node 24 lub nowszego i pnpm 12 (przez corepack).

1. Skopiuj `.env.example` do `.env`. Ustaw `POSTGRES_PASSWORD`, wpisz to samo hasło w `DATABASE_URL`, uzupełnij
   `BETTER_AUTH_SECRET` i `ENCRYPTION_KEYS` według komentarzy w pliku i odkomentuj `COMPOSE_FILE`.
2. Uruchom `docker compose up --build -d --wait`.
3. Załóż konto: `docker compose exec web node cli.mjs create-member --email ty@example.com --name "Imię Nazwisko"`.
4. Otwórz <http://localhost:3004> i zaloguj się. Połącz DataForSEO i OpenRouter, a potem dodaj stronę: Echolot
   ją przeczyta, zaproponuje profil firmy do poprawienia, pozwoli połączyć dane strony z Google albo to pominąć, oraz wypisze fakty i sprzeczności. Potem zaproponuje od 15 do 20 pytań do zatwierdzenia. Przycisk „Zatwierdź i zacznij audyt zero” mierzy punkt wyjścia.

Dalsze kroki: [docs/guides/getting-started.md](docs/guides/getting-started.md) i [docs/guides/connect-tools.md](docs/guides/connect-tools.md) oraz [docs/guides/competitors.md](docs/guides/competitors.md), [docs/guides/links.md](docs/guides/links.md) i [docs/guides/articles.md](docs/guides/articles.md) (po angielsku), logi serwera:
[docs/guides/server-logs.md](docs/guides/server-logs.md), polecenia:
[docs/reference/cli.md](docs/reference/cli.md), zmienne: [docs/reference/environment.md](docs/reference/environment.md), polecenia dla programistów:
[AGENTS.md](AGENTS.md) (po angielsku).

## Współtworzenie

Kod jest otwarty: możesz go używać, zmieniać i kopiować do własnego repozytorium. Rozwija go tutaj tylko zespół
OpenWave-AppWave, więc nie przyjmujemy zmian z zewnątrz. Zgłoszenia błędów i pomysły są mile widziane. Szczegóły:
[CONTRIBUTING.md](CONTRIBUTING.md) (po angielsku).

## Bezpieczeństwo

Lukę zgłoś prywatnie, tak jak opisuje [SECURITY.md](.github/SECURITY.md) (po angielsku).

## Licencja

[MIT](LICENSE), © 2026 OpenWave-AppWave; wtyczka WordPress w `plugins/wordpress` jest na licencji GPL-2.0-or-later. Echolot nie jest powiązany z dostawcami, z którymi się łączy, a ich nazwy należą
do właścicieli. Używasz własnych kont i kluczy, na warunkach tych dostawców.
