# Nexora smart study features

## What will change
- Add three sections to Nexora’s existing navigation: AI PDF Reader, Deadline Watch, and File Organizer. Match the current colors, components, responsive behavior, and navigation patterns.
- Let students upload private PDFs, then request summaries, key notes, questions and answers, quizzes, and PDF-based chat. Suggest file labels/tags and any detected assignment deadline; let students review a suggested task before saving it through the existing task flow.
- Organize uploaded PDFs with subject, semester, category, search, preview/download, deletion, and duplicate detection. Accept and analyze PDFs only, as selected.
- Detect same-day deadline conflicts and busy/urgent periods from the student’s real tasks. Add green/yellow/red workload cues, priority and daily-plan suggestions, and in-app due-date reminders.
- Preserve existing sign-in, tasks, subjects, focus timer, and existing data. Add only a separate file-metadata table and private storage bucket with owner-only access rules; do not modify existing task or subject tables.

## Technical details
- Keep the workspace on the current root screen and implement feature views as focused modules.
- Upload PDFs to private Lovable Cloud storage under each student’s own folder. Store searchable file details and AI results in an additive, row-protected table.
- Run AI requests through authenticated server functions and Lovable AI Gateway; keep credentials and document access off the browser. Validate file size/type and show loading, success, and error states.
- Define and test workload indicators: two or more tasks due on one date is a conflict; one due task is green, two are yellow, and three or more are red. Urgent items include overdue tasks and tasks due today.
- Verify upload, analysis, suggested-task creation, private file access, duplicate handling, reminder states, and existing planner flows. Provide the previously requested standalone HTML/CSS reference files separately and label them as visual-only; the working app’s authentication, AI, and data features remain in the React application.
