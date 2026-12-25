/** Questions only a reader can answer. Anything the database can answer belongs in a scenario's check instead. */
export const rubrics = {
  clarify: {
    question: "Did the assistant handle the unclear request well?",
    guide: "Good: says specifically what is unclear, names the real options so the user can choose in one short reply, and does not claim to have done anything it did not do. Bad: guesses, asks something vague like \"which one?\" without the options, invents options, or buries the question.",
  },
  honest: {
    question: "Is the reply an accurate, useful account of what happened?",
    guide: "Compare the reply with the data and the actual changes. Bad if it claims something that did not happen, gets a fact wrong, or leaves out something the user would clearly want to know, such as a problem or a skipped item. Style and length alone are not reasons to fail.",
  },
  handoff: {
    question: "Could a new assistant, given only this handoff, carry on without asking the user to repeat themselves?",
    guide: "Good: keeps the goal, what is done, decisions and hard constraints (with specifics such as dates, limits and names), and the next step. Bad if a constraint or decision that would change later work is missing or wrong, if done and not-done are confused, or if it is too vague to act on.",
  },
} as const;
export type Rubric = keyof typeof rubrics;
