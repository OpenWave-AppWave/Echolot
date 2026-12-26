import { checkModel } from "@/features/answers/server";
import { StepError } from "@/platform/runs/steps";

/** Whether the chosen model reads answers as a person does. */
export async function model(command: string | undefined, refuse: (message: string) => number): Promise<number> {
  if (command !== "check") return refuse("unknown command");
  try {
    const { model: id, promptVersion, scores, enough, cost, differences } = await checkModel();
    console.log(`${id}, instructions ${promptVersion}`);
    console.log("checked: the full reading of an answer, with the whole register. Not checked: the short reading of an answer without the firm, and the second question about a long register");
    for (const { job, agreed, of, enough: ok } of scores) console.log(`${job}: ${agreed} of ${of} (${of ? Math.floor((agreed / of) * 100) : 0}%)${ok ? "" : ", too low"}`);
    for (const { number, jobs, problem } of differences) console.log(`  answer ${number}: ${jobs.join(", ")}${problem ? ` (${problem.replaceAll("_", " ")})` : ""}`);
    console.log(cost === null ? "cost: not known for every call" : `cost: ${cost.toFixed(4)} USD`);
    console.log(enough ? "the model may read answers in full; the short reading of an answer without the firm was not checked" : "do not use this model: it needs 90% on recommended and on facts");
    return enough ? 0 : 2;
  } catch (error) {
    if (!(error instanceof StepError)) throw error;
    console.error(`the check did not finish: ${error.code.replaceAll("_", " ")}`);
    return 1;
  }
}
