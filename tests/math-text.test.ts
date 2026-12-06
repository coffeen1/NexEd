import assert from "node:assert/strict";
import { test } from "node:test";
import { prepareMath } from "../lib/math-text";

test("keeps real inline math", () => {
  assert.equal(prepareMath("The fraction is $T/(T+F)$, where $T$ is a count."), "The fraction is $T/(T+F)$, where $T$ is a count.");
  assert.equal(prepareMath("Compute $(2 + 4) / 2 = 3$ by hand."), "Compute $(2 + 4) / 2 = 3$ by hand.");
});

test("escapes money so it is not typeset", () => {
  assert.equal(prepareMath("It earns $75,000 a year. Is that worth $750,000 or $1.5 million?"), "It earns \\$75,000 a year. Is that worth \\$750,000 or \\$1.5 million?");
  assert.equal(prepareMath("between $5 and $10"), "between \\$5 and \\$10");
  assert.equal(prepareMath("$5/$10"), "\\$5/\\$10");
});

test("mixes math and money", () => {
  assert.equal(prepareMath("Value $V = N/c$ on a $2 million deal"), "Value $V = N/c$ on a \\$2 million deal");
});

test("converts LaTeX bracket delimiters", () => {
  assert.equal(prepareMath("so \\(x^2\\) grows"), "so $x^2$ grows");
  assert.equal(prepareMath("see \\[a+b\\] here"), "see \n$$\na+b\n$$\n here");
});

test("leaves display math and code alone", () => {
  assert.equal(prepareMath("$$\\frac{a}{b}$$"), "$$\n\\frac{a}{b}\n$$", "a formula alone on its line is shown as display math");
  assert.equal(prepareMath("so $$x$$ inline"), "so $$x$$ inline");
  assert.equal(prepareMath("run `echo $HOME and $PATH` now"), "run `echo $HOME and $PATH` now");
  assert.equal(prepareMath("```sh\necho $5 $x$\n```"), "```sh\necho $5 $x$\n```");
});

test("does not join dollars across paragraphs", () => {
  assert.equal(prepareMath("costs $5\n\nthen $x$"), "costs \\$5\n\nthen $x$");
});
