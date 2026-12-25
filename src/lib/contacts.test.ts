import { describe, expect, it } from "vitest";
import { sameAddress, samePhone } from "./contacts";

describe("[W4e] two contacts of one firm", () => {
  it.each([
    ["+48 123 456 789", "+48 123 456 789", "same"], ["+48 123 456 789", "123-456-789", "spelling"], ["+48 123 456 789", "+48 123 456 780", "differs"], ["+48 123 456 789", null, "unknown"], ["112", "112", "unknown"],
  ])("phones %s and %s: %s", (a, b, said) => expect(samePhone(a, b)).toBe(said));
  it.each([
    ["Długa 5, Kraków", "ul. Długa 5, 31-147 Kraków", "spelling"], ["Długa 5", "Długa 5", "same"], ["Długa 5", "Długa 5/2", "spelling"], ["Długa 5", "Długa 7", "differs"], ["Długa 5", "Krótka 5", "differs"],
    ["3 Maja 5", "ul. 3 Maja 5, Kraków", "spelling"], ["3 Maja", "3 Maja 5", "unknown"], ["ul. gen. Andersa 10", "Andersa 10", "spelling"], ["św. Jana 5", "Świętego Jana 5", "spelling"], ["J. Piłsudskiego 1", "Józefa Piłsudskiego 1", "spelling"], ["Dluga 5", "Długa 5", "spelling"], ["Andersa 10", "Bema 10", "differs"], ["Kraków", "Długa 5", "unknown"], ["221b Baker Street, London", "221B Baker Street", "spelling"],
  ])("addresses %s and %s: %s", (a, b, said) => expect(sameAddress(a, b)).toBe(said));
});
