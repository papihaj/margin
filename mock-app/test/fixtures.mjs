// Three checked cards for tests that need some to start with.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { newCard, emptyData, DAY } from "../server/core.mjs";

const CARDS = [
  { id: "sample-names", title: "Agent basics", highlight: "tool name",
    question: "Why do clear names matter so much for a tool call?",
    answer: "The name is what the model chooses by. If names are vague or alike, it has to guess." },
  { id: "sample-subagent", title: "Agent basics", highlight: "subagent",
    question: "How is a subagent also a tool call?",
    answer: "The main agent calls it with a job and gets back a result, like any other tool." },
  { id: "sample-spacing", title: "How memory works", highlight: "spacing effect",
    question: "Why does a gap between reviews help you remember?",
    answer: "Recalling takes more effort after a gap, and that effort strengthens the memory." },
];

export const sampleCards = (now = Date.now()) =>
  CARDS.map(({ title, highlight, ...card }, index) =>
    newCard({ ...card, type: "why", source: { url: `https://example.com/${card.id}`, title, highlight } }, now - (21 - index) * DAY));

export function seed(dataDir, cards = sampleCards()) {
  writeFileSync(join(dataDir, "cards.json"), JSON.stringify({ ...emptyData(), cards }, null, 2));
  return dataDir;
}
