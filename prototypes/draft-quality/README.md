# Draft quality prototype (throwaway)

Question: can Claude draft concept cards from real highlights that are worth keeping?

Variants:
- A: one direct drafting pass.
- B: write one candidate per supported question type, critique them, pick one.

Decision rule, written before the first run (proposed bar, change it if you disagree):
- A variant passes if the owner keeps at least 9 of 12 cards unedited and no kept card has an answer the passage does not support.
- B replaces A only if it beats A by more than the gap between two runs of the same variant.
- The model judge is a second opinion. Only the owner's ratings decide.

Limits: 12 highlights picked by the builder from 5 public pages, not the owner's own reading.

Run: `sh fetch.sh`, then `node run.mjs`, then `open out/review.html`. It uses your Claude Code login.
Saved drafts and verdicts in `out/` are reused. Pass `--fresh` to redraft.

## First results, 2026-11-26

Drafts by claude-sonnet-5-5 at low effort. Judge was claude-opus-5-5, one pass.

| | A | B |
|---|---|---|
| Cards passing all automated checks, run 1 and run 2 (of 12) | 11, 11 | 12, 12 |
| Judge keep / edit / discard, each run | 10 / 1 / 1 | 10 / 1 / 1 |
| Answers the judge called unsupported (24 cards) | 0 | 0 |
| Median seconds per draft, 24 drafts (range) | 1.9 (1.6 to 3.9) | 5.9 (4.4 to 7.3) |
| Output tokens, 3 highlights probed separately | 210 to 275 | 745 to 813 |

- Judge counts tie, so by the rule above B does not replace A. Owner ratings are still pending.
- All 4 drafts for the code-only highlight (proxy-revalidate) were header syntax trivia. The drafter has no way to decline.
- The judge looks lenient. It kept idle-timer cards whose question nearly gives away the answer.
- Both A failures were the no-cache question exceeding 110 characters. It still fit on the card.
- Times come from the Claude Code CLI with 4 calls in parallel on a busy machine. They are not product latency.
