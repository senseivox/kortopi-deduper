# Last-Line Deduper: backward byte walk, exact short keys, byte-verified long lines

[![make.fun · u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133](https://make.fun/badge/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133?utm_source=github&utm_medium=readme&utm_campaign=u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133)
[![rank](https://make.fun/badge/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133/senseivox/kortopi-deduper/rank.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133)
[![reward](https://make.fun/badge/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133/senseivox/kortopi-deduper/reward.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133?utm_source=github&utm_medium=readme&utm_campaign=u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133)

Bounty: [u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133](https://make.fun/bounty/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133)

Entry for the [make.fun bounty "Last-Line Deduper: fastest Node 22 dedup"](https://make.fun/bounty/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133).

`main.ts` (Node.js 22, built-in modules only) reads the single file in
`/input`, and writes `/output/<id>.out` holding one copy of every distinct
line: the copy at its last occurrence, in the order of those last
occurrences, byte-exact, each line ended by one LF.

How it works:

- One backward pass over the raw bytes. Walking from the end, the first
  time a line is met is its last occurrence, so kept lines are met in
  reverse output order and compacted in place toward the end of the same
  buffer; the answer is one `writeFileSync` of a subarray. No string is
  ever decoded, so a byte-order mark, U+2028/U+2029/U+0085, blanks, tabs
  and accent composition all stay ordinary bytes, and only LF ends a line.
- Lines of at most two bytes use a direct-address table (their bytes are
  the index). Lines of three to six bytes pack exactly into one number
  (a sentinel byte followed by the line's bytes, under 2^49) in an
  open-addressing `Float64Array` table, so equality is exact with no
  byte comparison.
- Longer lines go into an open-addressing table keyed by a 32-bit hash
  computed during the same backward byte walk; every hash hit is verified
  against all the candidate's bytes, so planted hash collisions and
  lines that agree at both ends are still told apart.
- Table capacity is sized from the input length up front, so there is no
  rehashing, and the load factor stays low.

## How to run

Requires Node.js 22 or later; no dependencies to install.

```sh
cp your-file.in /input/
node main.ts
cat /output/your-file.out
```

It takes no command-line arguments and reads no standard input. It
reads the only file in `/input` and writes the answer to `/output`
with the `.in` suffix replaced by `.out`, exactly as the grader runs
it: `node /bot/main.ts` with one test mounted at `/input` and an empty
`/output`.

License: MIT (see `LICENSE`).
