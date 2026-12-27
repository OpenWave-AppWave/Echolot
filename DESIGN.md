# Design

The interface comes from the Ocean design system, shared by the OpenWave-AppWave apps. The system is kept in a separate
private repository and copied into this one by a script.

- Files that start with "Synced from design-system/" are copies: `src/components/`, `src/app/globals.css`,
  `src/app/motion.css` and part of `messages/`. A change made here is lost at the next sync. If you run a fork, you own
  those files and can edit them.
- App code uses the system's tokens and components. It adds no colours, font sizes, radii or shadows of its own.
- Colour always comes with a word. A figure always says what it is compared with.
- Both themes, 390 and 1440 px wide screens and keyboard use are checked for every screen (WCAG 2.2 AA).

## Words

One thing has one word, in every screen and both languages.

| Polish | English | Means |
|---|---|---|
| runda | round | at most three tasks and the measurement after them |
| zadanie | task | one thing to do on the website |
| pomiar | measurement | asking the assistants the approved questions |
| odpowiedź | answer | what an assistant said to one question |
| polecenie | recommendation | an answer that advises choosing a firm |
| źródło | source | a page an answer rests on |
| fakt | fact | what is true of the firm, as a member confirmed it |
| połączenie | connection | access to a data source; the verbs are "połącz" and "connect" |

"Przebieg" (run) stays for any run of the app, not only a measurement.
