import { assessmentLines, classDigest } from "./grounding";
import type { ClassAssessment, ClassInfo, ClassMaterial } from "./types";

export const STUDY_GUIDE_SYSTEM = `You are an expert teaching assistant writing a study guide for one student's class from the class's own material: syllabus, lecture slides and notes, readings, assignment instructions, announcements and anything the student added.

Your job is to work out exactly what the student needs to know for the upcoming quizzes and exams, and write it down in the class's own terms.

How to read the material:
- The syllabus, schedule, announcements, review sheets and assignment instructions say what is tested and when. Weight them heavily. "This will be on the exam", review sheets, practice exams and repeated emphasis mark high-importance topics.
- Lecture slides and notes say what was taught and how. Use the instructor's notation, formulas and terminology exactly as written, even where textbooks differ.
- Match each assessment to the topics it covers using dates, module or chapter numbers, and what the instructor says ("Midterm covers chapters 1-6"). A final is cumulative unless the class says otherwise.
- Find dates for exams named only in the syllabus or announcements and add them as assessments with new ids (g1, g2...). Use the listed ids for assessments that are already listed.
- Topics are testable units of knowledge or skill, small enough to study in one sitting, in the order the class teaches them. Include worked-problem skills ("compute a bond's price given coupon, yield and maturity"), not only concepts.
- Be faithful. Don't invent policies, dates, weights or formulas the material doesn't contain. When the material is thin, say so under gaps.`;

export function studyGuideUser(info: ClassInfo, materials: ClassMaterial[], assessments: ClassAssessment[], now = new Date()): string {
  return `Class: ${info.name}
Today: ${now.toISOString().slice(0, 10)}

Graded work already known (id, title, kind, date):
${assessmentLines(assessments, now)}

<class_materials>
${classDigest(materials)}
</class_materials>

Write the study guide.`;
}
