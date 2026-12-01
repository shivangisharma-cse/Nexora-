import { z } from "zod";

export const MAX_STUDY_TEXT_CHARS = 140_000;

export const studyQuestionSchema = z.object({
  question: z.string().trim().min(1).max(600),
  answer: z.string().trim().min(1).max(1600),
}).strict();

export const studyQuizQuestionSchema = z.object({
  question: z.string().trim().min(1).max(600),
  options: z.array(z.string().trim().min(1).max(400)).length(4),
  answerIndex: z.number().int().min(0).max(3),
  explanation: z.string().trim().min(1).max(1200),
}).strict();

export const studyAnalysisSchema = z.object({
  summary: z.string().trim().min(1).max(4000),
  keyPoints: z.array(z.string().trim().min(1).max(600)).min(3).max(10),
  questions: z.array(studyQuestionSchema).min(3).max(8),
  quiz: z.array(studyQuizQuestionSchema).min(3).max(8),
  tags: z.array(z.string().trim().min(1).max(40)).max(12),
  category: z.enum(["assignment", "project", "exam", "notes", "certificate", "study_material", "other"]),
  displayName: z.string().trim().min(1).max(150),
  suggestedTaskTitle: z.string().trim().max(160).nullable(),
  detectedDueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
}).strict();

export type StudyAnalysis = z.infer<typeof studyAnalysisSchema>;
export type StudyQuestion = z.infer<typeof studyQuestionSchema>;
export type StudyQuizQuestion = z.infer<typeof studyQuizQuestionSchema>;

export const studyAnalysisJsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    summary: { type: "string" },
    keyPoints: { type: "array", items: { type: "string" }, minItems: 3, maxItems: 10 },
    questions: {
      type: "array",
      minItems: 3,
      maxItems: 8,
      items: {
        type: "object",
        additionalProperties: false,
        properties: { question: { type: "string" }, answer: { type: "string" } },
        required: ["question", "answer"],
      },
    },
    quiz: {
      type: "array",
      minItems: 3,
      maxItems: 8,
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          question: { type: "string" },
          options: { type: "array", items: { type: "string" }, minItems: 4, maxItems: 4 },
          answerIndex: { type: "integer", minimum: 0, maximum: 3 },
          explanation: { type: "string" },
        },
        required: ["question", "options", "answerIndex", "explanation"],
      },
    },
    tags: { type: "array", items: { type: "string" }, maxItems: 12 },
    category: { type: "string", enum: ["assignment", "project", "exam", "notes", "certificate", "study_material", "other"] },
    displayName: { type: "string" },
    suggestedTaskTitle: { type: ["string", "null"] },
    detectedDueDate: { type: ["string", "null"], format: "date" },
  },
  required: ["summary", "keyPoints", "questions", "quiz", "tags", "category", "displayName", "suggestedTaskTitle", "detectedDueDate"],
} as const;