import { unstable_rethrow } from "next/navigation";

/** An action whose request may fail (no network, a server that does not answer): the form then says so and keeps what was typed. */
export const settle =
  <A extends unknown[], R>(action: (...args: A) => Promise<R>) =>
  async (...args: A): Promise<R | { ok: false; error: "generic" }> => {
    try {
      return await action(...args);
    } catch (error) {
      unstable_rethrow(error);
      return { ok: false, error: "generic" };
    }
  };

/** When what had the focus is gone, the keyboard goes on from the page's content, not from its very start. */
export const focusContent = () => {
  const main = document.getElementById("main");
  if (!main) return;
  // The door screens draw a main that cannot take the focus by itself.
  main.tabIndex = -1;
  main.focus({ preventScroll: true });
};

/** The same for a step that may take its own button away: one that stays keeps the focus. */
export const focusIfLost = () => {
  setTimeout(() => document.activeElement === document.body && focusContent());
};
