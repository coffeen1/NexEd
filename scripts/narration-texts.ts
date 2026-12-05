import { fakeLesson } from "../src/engine/fake-lesson";
const texts = new Set<string>();
for (const u of ["m1u1", "m1u2"]) {
  const l = fakeLesson(`Unit ${u}: X: y\n`);
  for (const s of l.sections) for (const sc of s.explainer) texts.add(sc.narration);
}
console.log(JSON.stringify([...texts]));
