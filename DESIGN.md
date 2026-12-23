# Design

The interface comes from the Ocean design system, shared by the OpenWave-AppWave apps. The system is kept in a separate
private repository and copied into this one by a script.

- Files that start with "Synced from design-system/" are copies: `src/components/`, `src/app/globals.css`,
  `src/app/motion.css` and part of `messages/`. A change made here is lost at the next sync. If you run a fork, you own
  those files and can edit them.
- App code uses the system's tokens and components. It adds no colours, font sizes, radii or shadows of its own.
- Colour always comes with a word. A figure always says what it is compared with.
- Both themes, 390 and 1440 px wide screens and keyboard use are checked for every screen (WCAG 2.2 AA).
